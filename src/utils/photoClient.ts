import type { Wine } from '../types/cellar';

export interface RealPhotoCandidate {
  title: string;
  sourceUrl: string;
  imageUrl: string;
  thumbnailUrl: string;
  width: number;
  height: number;
  domain: string;
  score: number;
}

export interface AutoFetchedPhotoResult {
  idVin: string;
  dataUrl: string;
  sourceDomain: string;
  sourceTitle: string;
  sourceUrl: string;
}

export async function searchRealBottlePhotos(
  wine: Pick<Wine, 'nom' | 'producteur' | 'millesime' | 'appellation' | 'region' | 'couleur'>,
  limit = 6
): Promise<RealPhotoCandidate[]> {
  const res = await fetch('/api/wine-photo/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      nom: wine.nom,
      producteur: wine.producteur,
      millesime: wine.millesime,
      appellation: wine.appellation,
      region: wine.region,
      couleur: wine.couleur,
      limit,
    }),
  });
  const payload = (await res.json().catch(() => ({}))) as {
    candidates?: RealPhotoCandidate[];
    error?: string;
  };
  if (!res.ok || !Array.isArray(payload.candidates)) {
    throw new Error(payload.error || 'Recherche de photo impossible.');
  }
  return payload.candidates;
}

export async function downloadRealBottlePhoto(
  imageUrl: string,
  fallbackUrl?: string
): Promise<{ dataUrl: string; domain: string }> {
  const res = await fetch('/api/wine-photo/download', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageUrl, fallbackUrl }),
  });
  const payload = (await res.json().catch(() => ({}))) as {
    dataUrl?: string;
    domain?: string;
    error?: string;
  };
  if (!res.ok || !payload.dataUrl) {
    throw new Error(payload.error || 'Téléchargement de la photo impossible.');
  }
  return { dataUrl: payload.dataUrl, domain: payload.domain || '' };
}

export async function autoFetchRealBottlePhotos(
  wines: Array<Pick<Wine, 'idVin' | 'nom' | 'producteur' | 'millesime' | 'appellation' | 'region' | 'couleur'>>
): Promise<AutoFetchedPhotoResult[]> {
  const res = await fetch('/api/wine-photo/auto-fetch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ wines }),
  });
  const payload = (await res.json().catch(() => ({}))) as {
    results?: AutoFetchedPhotoResult[];
    error?: string;
  };
  if (!res.ok || !Array.isArray(payload.results)) {
    throw new Error(payload.error || 'Récupération automatique des photos impossible.');
  }
  return payload.results;
}

export function hasRealBottlePhoto(wine: Pick<Wine, 'photoUrl' | 'photoSource'>): boolean {
  const url = (wine.photoUrl || '').trim();
  if (!url) return false;
  if (wine.photoSource === 'manual' || wine.photoSource === 'web') return true;
  return url.startsWith('data:image/') || /^https?:\/\//i.test(url);
}
