import type { CellarData } from '../types/cellar';

const DB_NAME = 'caveau_cellar_db';
const DB_VERSION = 2;
const STORE_NAME = 'cellar';
const PHOTOS_STORE_NAME = 'photos';
const RECORD_KEY = 'active_data';
const LS_FALLBACK_KEY = 'caveau_cellar_data_v1';

// In-memory cache of last persisted base64 photo per wine so small edits never rewrite all photos.
const lastSavedPhotos = new Map<string, string>();
let lastSavedPhotoKeys = new Set<string>();

function isHeavyInlinePhoto(url?: string): url is string {
  return Boolean(url && url.startsWith('data:image/') && url.length > 4_000);
}

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (cachedDbPromise) return cachedDbPromise;
  cachedDbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      cachedDbPromise = null;
      reject(new Error('IndexedDB indisponible'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
      if (!db.objectStoreNames.contains(PHOTOS_STORE_NAME)) {
        db.createObjectStore(PHOTOS_STORE_NAME);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        cachedDbPromise = null;
      };
      db.onclose = () => {
        cachedDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      cachedDbPromise = null;
      reject(req.error ?? new Error('Erreur ouverture IndexedDB'));
    };
  });
  return cachedDbPromise;
}

export async function loadCellarData(): Promise<CellarData | null> {
  // Try IndexedDB first
  try {
    const db = await openDb();
    const { data, photosMap } = await new Promise<{
      data: CellarData | undefined;
      photosMap: Map<string, string>;
    }>((resolve, reject) => {
      const hasPhotos = db.objectStoreNames.contains(PHOTOS_STORE_NAME);
      const tx = db.transaction(
        hasPhotos ? [STORE_NAME, PHOTOS_STORE_NAME] : [STORE_NAME],
        'readonly'
      );
      const cellarStore = tx.objectStore(STORE_NAME);
      const cellarReq = cellarStore.get(RECORD_KEY);
      const photosMap = new Map<string, string>();

      let data: CellarData | undefined;
      cellarReq.onsuccess = () => {
        data = cellarReq.result as CellarData | undefined;
      };

      if (hasPhotos) {
        const photoStore = tx.objectStore(PHOTOS_STORE_NAME);
        const cursorReq = photoStore.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (cursor) {
            if (typeof cursor.key === 'string' && typeof cursor.value === 'string') {
              photosMap.set(cursor.key, cursor.value);
            }
            cursor.continue();
          }
        };
      }

      tx.oncomplete = () => resolve({ data, photosMap });
      tx.onerror = () => reject(tx.error);
    });

    if (data && Array.isArray(data.wines)) {
      lastSavedPhotos.clear();
      lastSavedPhotoKeys = new Set<string>();
      const mergedWines = data.wines.map((w) => {
        const externalPhoto = photosMap.get(w.idVin);
        const effectivePhoto = externalPhoto || w.photoUrl;
        if (isHeavyInlinePhoto(effectivePhoto)) {
          // Track only already-split photos so legacy inline photos migrate on next save.
          if (externalPhoto) {
            lastSavedPhotos.set(w.idVin, externalPhoto);
            lastSavedPhotoKeys.add(w.idVin);
          }
        }
        return effectivePhoto && effectivePhoto !== w.photoUrl
          ? { ...w, photoUrl: effectivePhoto }
          : w;
      });
      return { ...data, wines: mergedWines };
    }
  } catch {
    // Fallback to localStorage below
  }

  try {
    const raw = localStorage.getItem(LS_FALLBACK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CellarData;
    if (parsed && Array.isArray(parsed.wines)) return parsed;
  } catch {
    return null;
  }

  return null;
}

export async function saveCellarData(data: CellarData): Promise<void> {
  // Save slim cellar document + only changed heavy photos to IndexedDB
  try {
    const nextPhotoKeys = new Set<string>();
    const photosToPut: Array<{ idVin: string; url: string }> = [];

    const slimWines = data.wines.map((w) => {
      if (isHeavyInlinePhoto(w.photoUrl)) {
        nextPhotoKeys.add(w.idVin);
        if (lastSavedPhotos.get(w.idVin) !== w.photoUrl) {
          photosToPut.push({ idVin: w.idVin, url: w.photoUrl });
        }
        return { ...w, photoUrl: undefined };
      }
      return w;
    });

    const keysToDelete: string[] = [];
    for (const prevKey of lastSavedPhotoKeys) {
      if (!nextPhotoKeys.has(prevKey)) {
        keysToDelete.push(prevKey);
      }
    }

    const slimData: CellarData = { ...data, wines: slimWines };

    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_NAME, PHOTOS_STORE_NAME], 'readwrite');
      tx.objectStore(STORE_NAME).put(slimData, RECORD_KEY);

      const photosStore = tx.objectStore(PHOTOS_STORE_NAME);
      for (const item of photosToPut) {
        photosStore.put(item.url, item.idVin);
      }
      for (const delKey of keysToDelete) {
        photosStore.delete(delKey);
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    for (const item of photosToPut) {
      lastSavedPhotos.set(item.idVin, item.url);
    }
    for (const delKey of keysToDelete) {
      lastSavedPhotos.delete(delKey);
    }
    lastSavedPhotoKeys = nextPhotoKeys;
    return;
  } catch {
    // Fallback to localStorage if IndexedDB is blocked
  }

  try {
    const slim: CellarData = {
      ...data,
      wines: data.wines.map((w) =>
        w.photoUrl && w.photoUrl.startsWith('data:image/') && w.photoUrl.length > 16_000
          ? { ...w, photoUrl: undefined, photoSource: undefined }
          : w
      ),
    };
    localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(slim));
  } catch (err) {
    console.warn('Impossible de sauvegarder localement :', err);
  }
}

export async function clearCellarStorage(): Promise<void> {
  lastSavedPhotos.clear();
  lastSavedPhotoKeys = new Set<string>();
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const hasPhotos = db.objectStoreNames.contains(PHOTOS_STORE_NAME);
      const tx = db.transaction(
        hasPhotos ? [STORE_NAME, PHOTOS_STORE_NAME] : [STORE_NAME],
        'readwrite'
      );
      tx.objectStore(STORE_NAME).delete(RECORD_KEY);
      if (hasPhotos) {
        tx.objectStore(PHOTOS_STORE_NAME).clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
  try {
    localStorage.removeItem(LS_FALLBACK_KEY);
  } catch {
    // ignore
  }
}
