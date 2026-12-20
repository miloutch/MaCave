import type { GeminiBatchEnrichmentItem, Wine } from '../types/cellar';
import { parseFrenchNumber } from './plocParser';

/**
 * Returns the list of key wine metadata fields that are currently missing or empty.
 */
export function getMissingWineFields(wine: Wine): string[] {
  const missing: string[] = [];
  if (!wine.producteur.trim()) missing.push('producteur');
  if (!wine.appellation.trim()) missing.push('appellation');
  if (!wine.region.trim()) missing.push('region');
  if (!wine.cepages.trim()) missing.push('cepages');
  if (!wine.apogee.trim()) missing.push('apogee');
  if (!wine.tempService.trim()) missing.push('tempService');
  if (wine.degreAlcool === null) missing.push('degreAlcool');
  if (!wine.commentaires.trim()) missing.push('commentaires');
  return missing;
}

/**
 * A wine is considered incomplete if it lacks essential oenological fields
 * or has not yet received AI enrichment notes.
 */
export function isWineIncomplete(wine: Wine): boolean {
  const missing = getMissingWineFields(wine);
  return missing.length >= 2 || (!wine.appellation.trim() && !wine.region.trim()) || !wine.cepages.trim() || !wine.apogee.trim();
}

export function countIncompleteWines(wines: Wine[]): number {
  return wines.reduce((acc, w) => acc + (isWineIncomplete(w) ? 1 : 0), 0);
}

/**
 * Safely merges a Gemini batch enrichment item into an existing Wine record.
 * When overwriteExisting is false (default), only empty/missing fields are filled.
 */
export function mergeBatchEnrichment(
  wine: Wine,
  item: GeminiBatchEnrichmentItem,
  overwriteExisting = false
): Wine {
  const pickStr = (current: string, candidate: string | undefined | null): string => {
    const clean = typeof candidate === 'string' ? candidate.trim() : '';
    if (!clean) return current;
    if (overwriteExisting || !current.trim()) return clean;
    return current;
  };

  const alcoholNum = parseFrenchNumber(item.alcohol);
  const priceNum =
    typeof item.estimated_price_eur === 'number' && Number.isFinite(item.estimated_price_eur) && item.estimated_price_eur > 0
      ? Math.round(item.estimated_price_eur)
      : null;

  const validColors = new Set(['Rouge', 'Blanc', 'Rosé', 'Effervescent', 'Liquoreux']);
  const nextColor =
    item.color && validColors.has(item.color) && (overwriteExisting || !wine.appellation.trim())
      ? item.color
      : wine.couleur;

  return {
    ...wine,
    producteur: pickStr(wine.producteur, item.producer),
    cuvee: pickStr(wine.cuvee, item.cuvee),
    appellation: pickStr(wine.appellation, item.appellation),
    region: pickStr(wine.region, item.region),
    pays: pickStr(wine.pays, item.country),
    couleur: nextColor,
    millesime:
      wine.millesime !== null && !overwriteExisting
        ? wine.millesime
        : typeof item.vintage === 'number' && item.vintage >= 1900 && item.vintage <= 2035
          ? item.vintage
          : wine.millesime,
    cepages: pickStr(wine.cepages, item.grapes),
    degreAlcool:
      wine.degreAlcool !== null && !overwriteExisting
        ? wine.degreAlcool
        : alcoholNum !== null && alcoholNum > 0 && alcoholNum <= 25
          ? alcoholNum
          : wine.degreAlcool,
    apogee: pickStr(wine.apogee, item.drink_window),
    tempService: pickStr(wine.tempService, item.serving_temp),
    estimation:
      wine.estimation !== null && !overwriteExisting
        ? wine.estimation
        : priceNum !== null
          ? priceNum
          : wine.estimation,
    commentaires: pickStr(wine.commentaires, item.style_notes),
    aiEnriched: true,
    aiDecantingAdvice: item.decanting_advice?.trim() || wine.aiDecantingAdvice,
    aiStyleNotes: item.style_notes?.trim() || wine.aiStyleNotes,
    aiFoodPairings:
      Array.isArray(item.food_pairings) && item.food_pairings.length > 0
        ? item.food_pairings.map((p) => String(p).trim()).filter(Boolean)
        : wine.aiFoodPairings,
    aiEstimationNote: item.estimation_note?.trim() || wine.aiEstimationNote,
  };
}
