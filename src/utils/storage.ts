import type { CellarData } from '../types/cellar';

const DB_NAME = 'caveau_cellar_db';
const DB_VERSION = 1;
const STORE_NAME = 'cellar';
const RECORD_KEY = 'active_data';
const LS_FALLBACK_KEY = 'caveau_cellar_data_v1';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB indisponible'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Erreur ouverture IndexedDB'));
  });
}

export async function loadCellarData(): Promise<CellarData | null> {
  // Try IndexedDB first
  try {
    const db = await openDb();
    const data = await new Promise<CellarData | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(RECORD_KEY);
      req.onsuccess = () => resolve(req.result as CellarData | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (data && Array.isArray(data.wines)) {
      return data;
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
  // Save to IndexedDB
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(data, RECORD_KEY);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
    db.close();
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
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const req = tx.objectStore(STORE_NAME).delete(RECORD_KEY);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
    db.close();
  } catch {
    // ignore
  }
  try {
    localStorage.removeItem(LS_FALLBACK_KEY);
  } catch {
    // ignore
  }
}
