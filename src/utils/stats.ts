import type { CellarData, CompactStockItem, MaturityStatus, Wine, WineColor } from '../types/cellar';
import { getMaturityStatus, MATURITY_LABELS } from './plocParser';
import { getBottleFormatBadge } from './winePhoto';

export interface ColorBreakdownItem {
  color: WineColor;
  bottles: number;
  references: number;
  value: number;
}

export interface NamedCountItem {
  label: string;
  bottles: number;
}

export interface MaturityBreakdownItem {
  status: MaturityStatus;
  label: string;
  bottles: number;
}

export interface ZoneColorCount {
  color: WineColor;
  bottles: number;
}

export interface ZoneBreakdownItem {
  id: string;
  nom: string;
  description?: string;
  lignes: number;
  colonnes: number;
  capacity: number;
  occupied: number;
  empty: number;
  references: number;
  estimatedValue: number;
  byColor: ZoneColorCount[];
}

export interface PriceComparisonEntry {
  wine: Wine;
  prixAchat: number;
  estimation: number | null;
  deltaUnit: number | null;
  deltaTotal: number | null;
  deltaPct: number | null;
  purchaseTotal: number;
  estimatedTotal: number | null;
}

export interface CellarStats {
  totalBottles: number;
  equivalent75clBottles: number;
  largeFormatCount: number;
  halfFormatCount: number;
  activeReferences: number;
  totalEstimatedValue: number;
  estimatedRefCount: number;
  estimatedCoveragePct: number;
  totalPurchaseValue: number;
  purchaseRefCount: number;
  purchaseCoveragePct: number;
  /** Active references that have BOTH prixAchat > 0 AND estimation > 0 */
  comparableRefCount: number;
  comparableBottleCount: number;
  comparablePurchaseValue: number;
  comparableEstimatedValue: number;
  comparableDeltaValue: number;
  comparableDeltaPct: number | null;
  drinkThisYearCount: number;
  atPeakCount: number;
  pastCount: number;
  unplacedCount: number;
  byColor: ColorBreakdownItem[];
  byRegion: NamedCountItem[];
  byVintage: NamedCountItem[];
  byMaturity: MaturityBreakdownItem[];
  byZone: ZoneBreakdownItem[];
}

export function computeZoneBreakdowns(data: CellarData): ZoneBreakdownItem[] {
  const winesById = new Map(data.wines.map((w) => [w.idVin, w]));
  const colorOrder: WineColor[] = ['Rouge', 'Blanc', 'Rosé', 'Effervescent', 'Liquoreux'];

  return data.zones.map((zone) => {
    const zoneSlots = data.slots.filter((s) => s.zoneName === zone.nom);
    const counts = new Map<WineColor, number>();
    const refIds = new Set<string>();
    let estimatedValue = 0;

    for (const s of zoneSlots) {
      const wine = winesById.get(s.idVin);
      const color: WineColor = wine?.couleur ?? 'Rouge';
      counts.set(color, (counts.get(color) ?? 0) + 1);
      refIds.add(s.idVin);
      if (wine?.estimation) {
        estimatedValue += wine.estimation;
      }
    }

    const capacity = Math.max(0, zone.lignes * zone.colonnes);
    const occupied = zoneSlots.length;
    const byColor: ZoneColorCount[] = colorOrder
      .map((color) => ({ color, bottles: counts.get(color) ?? 0 }))
      .filter((c) => c.bottles > 0);

    return {
      id: zone.id,
      nom: zone.nom,
      description: zone.description,
      lignes: zone.lignes,
      colonnes: zone.colonnes,
      capacity,
      occupied,
      empty: Math.max(0, capacity - occupied),
      references: refIds.size,
      estimatedValue,
      byColor,
    };
  });
}

export function computeCellarStats(
  data: CellarData,
  referenceYear = new Date().getFullYear()
): CellarStats {
  let totalBottles = 0;
  let equivalent75clBottles = 0;
  let largeFormatCount = 0;
  let halfFormatCount = 0;
  let activeReferences = 0;
  let totalEstimatedValue = 0;
  let estimatedRefCount = 0;
  let totalPurchaseValue = 0;
  let purchaseRefCount = 0;
  let comparableRefCount = 0;
  let comparableBottleCount = 0;
  let comparablePurchaseValue = 0;
  let comparableEstimatedValue = 0;
  let drinkThisYearCount = 0;
  let atPeakCount = 0;
  let pastCount = 0;

  const colorMap = new Map<WineColor, { bottles: number; references: number; value: number }>([
    ['Rouge', { bottles: 0, references: 0, value: 0 }],
    ['Blanc', { bottles: 0, references: 0, value: 0 }],
    ['Rosé', { bottles: 0, references: 0, value: 0 }],
    ['Effervescent', { bottles: 0, references: 0, value: 0 }],
    ['Liquoreux', { bottles: 0, references: 0, value: 0 }],
  ]);
  const regionMap = new Map<string, number>();
  const vintageMap = new Map<string, number>();
  const maturityMap = new Map<MaturityStatus, number>([
    ['to_drink', 0],
    ['peak', 0],
    ['wait', 0],
    ['past', 0],
    ['unknown', 0],
  ]);

  for (const w of data.wines) {
    if (w.stock <= 0) continue;
    activeReferences++;
    totalBottles += w.stock;

    const fmt = getBottleFormatBadge(w.formatBouteille);
    if (fmt) {
      equivalent75clBottles += w.stock * fmt.factor75cl;
      if (fmt.factor75cl >= 2) largeFormatCount += w.stock;
      else if (fmt.factor75cl < 0.7) halfFormatCount += w.stock;
    } else {
      equivalent75clBottles += w.stock;
    }

    const hasEstimation =
      w.estimation !== null && w.estimation !== undefined && w.estimation > 0;
    const hasPurchase =
      w.prixAchat !== null && w.prixAchat !== undefined && w.prixAchat > 0;

    if (hasEstimation) {
      estimatedRefCount++;
    }
    const val = (hasEstimation ? w.estimation! : 0) * w.stock;
    totalEstimatedValue += val;

    if (hasPurchase) {
      purchaseRefCount++;
      const buyVal = w.prixAchat! * w.stock;
      totalPurchaseValue += buyVal;
      if (hasEstimation) {
        comparableRefCount++;
        comparableBottleCount += w.stock;
        comparablePurchaseValue += buyVal;
        comparableEstimatedValue += val;
      }
    }

    const col = colorMap.get(w.couleur);
    if (col) {
      col.bottles += w.stock;
      col.references += 1;
      col.value += val;
    }

    const reg = w.region.trim() || 'Autre';
    regionMap.set(reg, (regionMap.get(reg) ?? 0) + w.stock);

    const vin = w.millesime ? String(w.millesime) : 'NM';
    vintageMap.set(vin, (vintageMap.get(vin) ?? 0) + w.stock);

    const mat = getMaturityStatus(w.apogee, referenceYear);
    maturityMap.set(mat, (maturityMap.get(mat) ?? 0) + w.stock);
    if (mat === 'to_drink') drinkThisYearCount += w.stock;
    if (mat === 'peak') atPeakCount += w.stock;
    if (mat === 'past') pastCount += w.stock;
  }

  const comparableDeltaValue =
    comparableRefCount > 0 ? comparableEstimatedValue - comparablePurchaseValue : 0;
  const comparableDeltaPct =
    comparableRefCount > 0 && comparablePurchaseValue > 0
      ? Math.round((comparableDeltaValue / comparablePurchaseValue) * 1000) / 10
      : null;

  const byColor: ColorBreakdownItem[] = Array.from(colorMap.entries())
    .map(([color, stats]) => ({ color, ...stats }))
    .filter((i) => i.bottles > 0)
    .sort((a, b) => b.bottles - a.bottles);

  const byRegion: NamedCountItem[] = Array.from(regionMap.entries())
    .map(([label, bottles]) => ({ label, bottles }))
    .sort((a, b) => b.bottles - a.bottles)
    .slice(0, 8);

  const byVintage: NamedCountItem[] = Array.from(vintageMap.entries())
    .map(([label, bottles]) => ({ label, bottles }))
    .sort((a, b) => {
      if (a.label === 'NM') return 1;
      if (b.label === 'NM') return -1;
      return Number(a.label) - Number(b.label);
    });

  const maturityOrder: MaturityStatus[] = ['past', 'to_drink', 'peak', 'wait', 'unknown'];
  const byMaturity: MaturityBreakdownItem[] = maturityOrder
    .map((status) => ({
      status,
      label: MATURITY_LABELS[status],
      bottles: maturityMap.get(status) ?? 0,
    }))
    .filter((i) => i.bottles > 0 || i.status !== 'past');

  return {
    totalBottles,
    equivalent75clBottles: Math.round(equivalent75clBottles * 10) / 10,
    largeFormatCount,
    halfFormatCount,
    activeReferences,
    totalEstimatedValue,
    estimatedRefCount,
    estimatedCoveragePct: activeReferences > 0 ? Math.round((estimatedRefCount / activeReferences) * 100) : 0,
    totalPurchaseValue,
    purchaseRefCount,
    purchaseCoveragePct: activeReferences > 0 ? Math.round((purchaseRefCount / activeReferences) * 100) : 0,
    comparableRefCount,
    comparableBottleCount,
    comparablePurchaseValue,
    comparableEstimatedValue,
    comparableDeltaValue,
    comparableDeltaPct,
    drinkThisYearCount,
    atPeakCount,
    pastCount,
    unplacedCount: data.unplaced.length,
    byColor,
    byRegion,
    byVintage,
    byMaturity,
    byZone: computeZoneBreakdowns(data),
  };
}

/**
 * Returns active-stock wines that have a recorded purchase price (`prixAchat > 0`),
 * paired with their current estimation and unit/total/percentage variations.
 */
export function computePriceComparisons(data: CellarData): PriceComparisonEntry[] {
  const entries: PriceComparisonEntry[] = [];
  for (const w of data.wines) {
    if (w.stock <= 0) continue;
    if (w.prixAchat === null || w.prixAchat === undefined || w.prixAchat <= 0) continue;
    const prixAchat = w.prixAchat;
    const hasEstimation =
      w.estimation !== null && w.estimation !== undefined && w.estimation > 0;
    const estimation = hasEstimation ? w.estimation! : null;
    const deltaUnit = estimation !== null ? estimation - prixAchat : null;
    const deltaTotal = deltaUnit !== null ? deltaUnit * w.stock : null;
    const deltaPct =
      deltaUnit !== null ? Math.round((deltaUnit / prixAchat) * 1000) / 10 : null;
    entries.push({
      wine: w,
      prixAchat,
      estimation,
      deltaUnit,
      deltaTotal,
      deltaPct,
      purchaseTotal: prixAchat * w.stock,
      estimatedTotal: estimation !== null ? estimation * w.stock : null,
    });
  }
  return entries;
}

/**
 * Build compact real-stock JSON array to inject into Gemini Sommelier prompts.
 * Strictly includes only wines with stock > 0.
 */
export function buildCompactStockForSommelier(
  data: CellarData,
  mode: 'ready' | 'all',
  referenceYear = new Date().getFullYear()
): CompactStockItem[] {
  const slotsByVin = new Map<string, string[]>();
  for (const s of data.slots) {
    const loc = `${s.zoneName} L${s.ligne}-C${s.colonne}`;
    const list = slotsByVin.get(s.idVin) ?? [];
    list.push(loc);
    slotsByVin.set(s.idVin, list);
  }

  return data.wines
    .filter((w) => {
      if (w.stock <= 0) return false;
      if (mode === 'ready') {
        const status = getMaturityStatus(w.apogee, referenceYear);
        return status === 'peak' || status === 'to_drink';
      }
      return true;
    })
    .map((w) => {
      const status = getMaturityStatus(w.apogee, referenceYear);
      return {
        idVin: w.idVin,
        nom: w.nom,
        producteur: w.producteur,
        millesime: w.millesime,
        couleur: w.couleur,
        region: w.region,
        appellation: w.appellation,
        cepages: w.cepages,
        apogee: w.apogee,
        statut: MATURITY_LABELS[status],
        stock: w.stock,
        emplacements: slotsByVin.get(w.idVin) ?? ['À placer'],
      };
    });
}
