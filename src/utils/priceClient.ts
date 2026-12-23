import type { Wine } from '../types/cellar';

export interface WinePriceOffer {
  domain: string;
  title: string;
  url: string;
  priceEur: number;
}

export interface WinePriceEstimateResult {
  idVin: string;
  priceEur: number;
  lowEur: number;
  highEur: number;
  offerCount: number;
  sourceLabel: string;
  sourceUrl: string;
  offers: WinePriceOffer[];
  checkedAt: string;
  matchKind?: 'exact' | 'closest_vintage';
  matchedVintage?: number | null;
}

function serializeWineForPriceLookup(w: Wine) {
  return {
    idVin: w.idVin,
    nom: w.nom,
    producteur: w.producteur,
    millesime: w.millesime,
    couleur: w.couleur,
    appellation: w.appellation,
    region: w.region,
    formatBouteille: w.formatBouteille,
  };
}

export async function fetchSingleWineMarketPrice(
  wine: Wine
): Promise<WinePriceEstimateResult | null> {
  const res = await fetch('/api/wine-price/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(serializeWineForPriceLookup(wine)),
  });
  const payload = (await res.json().catch(() => ({}))) as {
    result?: WinePriceEstimateResult | null;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(payload.error || 'Impossible de rechercher le prix actuel.');
  }
  return payload.result ?? null;
}

export async function autoFetchWineMarketPrices(
  wines: Wine[]
): Promise<WinePriceEstimateResult[]> {
  const res = await fetch('/api/wine-price/auto-fetch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ wines: wines.map(serializeWineForPriceLookup) }),
  });
  const payload = (await res.json().catch(() => ({}))) as {
    results?: WinePriceEstimateResult[];
    error?: string;
  };
  if (!res.ok || !Array.isArray(payload.results)) {
    throw new Error(payload.error || 'Erreur lors de la recherche de prix en ligne.');
  }
  return payload.results;
}
