import type {
  CellarData,
  CellarSlot,
  CellarZone,
  ConsumedEntry,
  Wine,
} from '../types/cellar';
import { buildUnplacedBottles } from './plocParser';

export function formatSlotCoord(zoneName: string, ligne: number, colonne: number): string {
  return `${zoneName} · L${ligne} C${colonne}`;
}

/**
 * Pick `count` slots of the same wine to consume, starting from `preferredSlot` if given,
 * and keeping selected slots grouped together (nearest Manhattan distance in the same casier)
 * or trimming from the edge of a row so remaining bottles stay contiguous.
 */
export function findGroupedSlotsToConsume(
  matchingSlots: CellarSlot[],
  count: number,
  preferredSlot?: { zoneName: string; ligne: number; colonne: number } | null
): Array<{ zoneName: string; ligne: number; colonne: number }> {
  if (count <= 0 || matchingSlots.length === 0) return [];
  const target = Math.min(count, matchingSlots.length);

  // Determine anchor slot: preferredSlot if it matches one of the wine's slots,
  // otherwise pick the last slot of the largest zone (edge bottle, preserving contiguous runs).
  let anchor: CellarSlot | undefined = preferredSlot
    ? matchingSlots.find(
        (s) =>
          s.zoneName === preferredSlot.zoneName &&
          s.ligne === preferredSlot.ligne &&
          s.colonne === preferredSlot.colonne
      )
    : undefined;

  if (!anchor) {
    const byZone = new Map<string, CellarSlot[]>();
    for (const s of matchingSlots) {
      const list = byZone.get(s.zoneName) ?? [];
      list.push(s);
      byZone.set(s.zoneName, list);
    }
    const largestZoneSlots = Array.from(byZone.values()).sort((a, b) => b.length - a.length)[0] ?? matchingSlots;
    const sorted = [...largestZoneSlots].sort((a, b) => b.ligne - a.ligne || b.colonne - a.colonne);
    anchor = sorted[0];
  }

  if (!anchor) return [];
  if (target === 1) {
    return [{ zoneName: anchor.zoneName, ligne: anchor.ligne, colonne: anchor.colonne }];
  }

  const remaining = matchingSlots.filter(
    (s) =>
      !(
        s.zoneName === anchor!.zoneName &&
        s.ligne === anchor!.ligne &&
        s.colonne === anchor!.colonne
      )
  );

  remaining.sort((a, b) => {
    const aSameZone = a.zoneName === anchor!.zoneName ? 0 : 1;
    const bSameZone = b.zoneName === anchor!.zoneName ? 0 : 1;
    if (aSameZone !== bSameZone) return aSameZone - bSameZone;

    const aDist = Math.abs(a.ligne - anchor!.ligne) + Math.abs(a.colonne - anchor!.colonne);
    const bDist = Math.abs(b.ligne - anchor!.ligne) + Math.abs(b.colonne - anchor!.colonne);
    if (aDist !== bDist) return aDist - bDist;

    const aSameRow = a.ligne === anchor!.ligne ? 0 : 1;
    const bSameRow = b.ligne === anchor!.ligne ? 0 : 1;
    if (aSameRow !== bSameRow) return aSameRow - bSameRow;

    return a.ligne - b.ligne || a.colonne - b.colonne;
  });

  return [anchor, ...remaining.slice(0, target - 1)].map((s) => ({
    zoneName: s.zoneName,
    ligne: s.ligne,
    colonne: s.colonne,
  }));
}

/**
 * Consume 1 or N bottles: decrements wine.stock, removes the targeted slot(s) (or unplaced bottles),
 * and appends dated entries to consumed history.
 */
export function consumeBottles(
  data: CellarData,
  idVin: string,
  slotsToRemove: Array<{ zoneName: string; ligne: number; colonne: number }>,
  count = 1,
  tastingNote?: string,
  tastingScore?: number | null
): { data: CellarData; removedSlots: CellarSlot[]; unplacedConsumedCount: number } {
  const wine = data.wines.find((w) => w.idVin === idVin);
  const requestedCount = Math.max(1, Math.round(count));
  if (!wine || wine.stock <= 0) {
    return { data, removedSlots: [], unplacedConsumedCount: 0 };
  }

  const effectiveCount = Math.min(requestedCount, wine.stock);
  const nextSlots = [...data.slots];
  const removedSlots: CellarSlot[] = [];
  const seenKeys = new Set<string>();

  for (const coord of slotsToRemove) {
    if (removedSlots.length >= effectiveCount) break;
    const key = `${coord.zoneName}::${coord.ligne}::${coord.colonne}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    const idx = nextSlots.findIndex(
      (s) =>
        s.zoneName === coord.zoneName &&
        s.ligne === coord.ligne &&
        s.colonne === coord.colonne &&
        s.idVin === idVin
    );
    if (idx !== -1) {
      removedSlots.push(nextSlots[idx]);
      nextSlots.splice(idx, 1);
    }
  }

  let remainingToConsume = effectiveCount - removedSlots.length;
  const unplacedForWine = data.unplaced.filter((u) => u.idVin === idVin).length;
  let unplacedConsumedCount = 0;

  if (remainingToConsume > 0 && unplacedForWine > 0) {
    const takeFromUnplaced = Math.min(remainingToConsume, unplacedForWine);
    unplacedConsumedCount += takeFromUnplaced;
    remainingToConsume -= takeFromUnplaced;
  }

  // If still more to consume than explicitly passed slots + unplaced, fall back to remaining placed slots of this wine
  while (remainingToConsume > 0) {
    const idx = nextSlots.findIndex((s) => s.idVin === idVin);
    if (idx === -1) break;
    removedSlots.push(nextSlots[idx]);
    nextSlots.splice(idx, 1);
    remainingToConsume--;
  }

  const totalRemoved = removedSlots.length + unplacedConsumedCount;
  if (totalRemoved === 0) {
    return { data, removedSlots: [], unplacedConsumedCount: 0 };
  }

  const nextWines = data.wines.map((w) => {
    if (w.idVin !== idVin) return w;
    const placedCount = nextSlots.filter((s) => s.idVin === idVin).length;
    return {
      ...w,
      stock: Math.max(0, w.stock - totalRemoved),
      stockEnCave: placedCount,
    };
  });

  const nowIso = new Date().toISOString();
  const cleanNote = tastingNote?.trim() || undefined;
  const cleanScore =
    typeof tastingScore === 'number' && Number.isFinite(tastingScore)
      ? Math.max(0, Math.min(20, Math.round(tastingScore * 2) / 2))
      : undefined;
  const newEntries: ConsumedEntry[] = [];

  for (const rs of removedSlots) {
    newEntries.push({
      id: `cons-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      idVin: wine.idVin,
      nomDuVin: wine.nom,
      producteur: wine.producteur,
      millesime: wine.millesime,
      couleur: wine.couleur,
      appellation: wine.appellation,
      region: wine.region,
      dateConsommation: nowIso,
      emplacement: formatSlotCoord(rs.zoneName, rs.ligne, rs.colonne),
      originalSlot: {
        zoneName: rs.zoneName,
        ligne: rs.ligne,
        colonne: rs.colonne,
      },
      noteDegustation: cleanNote,
      noteDegustationScore: cleanScore,
    });
  }

  for (let i = 0; i < unplacedConsumedCount; i++) {
    newEntries.push({
      id: `cons-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      idVin: wine.idVin,
      nomDuVin: wine.nom,
      producteur: wine.producteur,
      millesime: wine.millesime,
      couleur: wine.couleur,
      appellation: wine.appellation,
      region: wine.region,
      dateConsommation: nowIso,
      emplacement: 'Hors plan / À placer',
      noteDegustation: cleanNote,
      noteDegustationScore: cleanScore,
    });
  }

  const nextUnplaced = buildUnplacedBottles(nextWines, nextSlots);

  return {
    removedSlots,
    unplacedConsumedCount,
    data: {
      ...data,
      updatedAt: nowIso,
      wines: nextWines,
      slots: nextSlots,
      unplaced: nextUnplaced,
      consumed: [...newEntries, ...data.consumed],
    },
  };
}

/**
 * Consume 1 bottle: decrements wine.stock, removes the targeted slot (or first slot of that wine),
 * and appends a dated entry to consumed history.
 */
export function consumeOneBottle(
  data: CellarData,
  idVin: string,
  slotToRemove?: { zoneName: string; ligne: number; colonne: number }
): { data: CellarData; removedSlot?: CellarSlot } {
  const wine = data.wines.find((w) => w.idVin === idVin);
  if (!wine || wine.stock <= 0) {
    return { data };
  }

  if (slotToRemove) {
    const res = consumeBottles(data, idVin, [slotToRemove], 1);
    return { data: res.data, removedSlot: res.removedSlots[0] };
  }

  const unplacedIdx = data.unplaced.findIndex((u) => u.idVin === idVin);
  if (unplacedIdx !== -1) {
    const res = consumeBottles(data, idVin, [], 1);
    return { data: res.data, removedSlot: undefined };
  }

  const firstSlot = data.slots.find((s) => s.idVin === idVin);
  const res = consumeBottles(
    data,
    idVin,
    firstSlot ? [{ zoneName: firstSlot.zoneName, ligne: firstSlot.ligne, colonne: firstSlot.colonne }] : [],
    1
  );
  return { data: res.data, removedSlot: res.removedSlots[0] };
}

/**
 * Move a bottle from one slot to an empty target slot.
 */
export function moveBottleSlot(
  data: CellarData,
  from: { zoneName: string; ligne: number; colonne: number },
  to: { zoneName: string; ligne: number; colonne: number }
): { data: CellarData; moved: boolean } {
  const fromIdx = data.slots.findIndex(
    (s) => s.zoneName === from.zoneName && s.ligne === from.ligne && s.colonne === from.colonne
  );
  if (fromIdx === -1) return { data, moved: false };

  const targetOccupied = data.slots.some(
    (s) => s.zoneName === to.zoneName && s.ligne === to.ligne && s.colonne === to.colonne
  );
  if (targetOccupied) return { data, moved: false };

  const nextSlots = [...data.slots];
  nextSlots[fromIdx] = {
    ...nextSlots[fromIdx],
    zoneName: to.zoneName,
    ligne: to.ligne,
    colonne: to.colonne,
  };

  return {
    moved: true,
    data: {
      ...data,
      updatedAt: new Date().toISOString(),
      slots: nextSlots,
    },
  };
}

/**
 * Place an unplaced bottle into a specific empty slot.
 */
export function placeUnplacedBottle(
  data: CellarData,
  unplacedId: string,
  target: { zoneName: string; ligne: number; colonne: number }
): { data: CellarData; placed: boolean } {
  const targetOccupied = data.slots.some(
    (s) => s.zoneName === target.zoneName && s.ligne === target.ligne && s.colonne === target.colonne
  );
  if (targetOccupied) return { data, placed: false };

  const item = data.unplaced.find((u) => u.id === unplacedId);
  if (!item) return { data, placed: false };

  const wine = data.wines.find((w) => w.idVin === item.idVin);
  if (!wine) return { data, placed: false };

  const newSlot: CellarSlot = {
    zoneName: target.zoneName,
    ligne: target.ligne,
    colonne: target.colonne,
    idVin: wine.idVin,
    nomDuVin: wine.nom,
    millesime: wine.millesime,
  };

  const nextSlots = [...data.slots, newSlot];
  const nextWines = data.wines.map((w) => {
    if (w.idVin !== wine.idVin) return w;
    const placedCount = nextSlots.filter((s) => s.idVin === w.idVin).length;
    return {
      ...w,
      stockEnCave: placedCount,
      stock: Math.max(w.stock, placedCount),
    };
  });

  return {
    placed: true,
    data: {
      ...data,
      updatedAt: new Date().toISOString(),
      wines: nextWines,
      slots: nextSlots,
      unplaced: buildUnplacedBottles(nextWines, nextSlots),
    },
  };
}

export interface SlotCoord {
  zoneName: string;
  ligne: number;
  colonne: number;
}

/**
 * Save a new or edited wine, optionally placing 1 or N bottles directly into target slot(s).
 */
export function upsertWine(
  data: CellarData,
  wine: Wine,
  targetSlotOrSlots?: SlotCoord | SlotCoord[] | null
): CellarData {
  const exists = data.wines.some((w) => w.idVin === wine.idVin);
  let nextSlots = [...data.slots];

  // Keep existing slot labels synchronized
  nextSlots = nextSlots.map((s) =>
    s.idVin === wine.idVin
      ? { ...s, nomDuVin: wine.nom, millesime: wine.millesime }
      : s
  );

  const requestedSlots = Array.isArray(targetSlotOrSlots)
    ? targetSlotOrSlots
    : targetSlotOrSlots
      ? [targetSlotOrSlots]
      : [];

  const seenCoords = new Set<string>();
  let addedSlotsCount = 0;

  for (const targetSlot of requestedSlots) {
    const key = `${targetSlot.zoneName}::${targetSlot.ligne}::${targetSlot.colonne}`;
    if (seenCoords.has(key)) continue;
    seenCoords.add(key);

    const occupied = nextSlots.some(
      (s) =>
        s.zoneName === targetSlot.zoneName &&
        s.ligne === targetSlot.ligne &&
        s.colonne === targetSlot.colonne
    );
    if (!occupied) {
      nextSlots.push({
        zoneName: targetSlot.zoneName,
        ligne: targetSlot.ligne,
        colonne: targetSlot.colonne,
        idVin: wine.idVin,
        nomDuVin: wine.nom,
        millesime: wine.millesime,
      });
      addedSlotsCount++;
    }
  }

  const placedCount = nextSlots.filter((s) => s.idVin === wine.idVin).length;
  const normalizedWine: Wine = {
    ...wine,
    stock: Math.max(wine.stock, addedSlotsCount > 0 ? placedCount : wine.stock),
    stockEnCave: placedCount,
  };

  const nextWines = exists
    ? data.wines.map((w) => (w.idVin === wine.idVin ? normalizedWine : w))
    : [normalizedWine, ...data.wines];

  // If wine has a new producer name and no producer record matches, create or leave IdContact
  const nextProducers = [...data.producers];
  if (normalizedWine.producteur && !normalizedWine.idContact) {
    const existingProd = nextProducers.find(
      (p) => p.nom.toLowerCase() === normalizedWine.producteur.toLowerCase()
    );
    if (existingProd) {
      normalizedWine.idContact = existingProd.idContact;
    }
  }

  return {
    ...data,
    updatedAt: new Date().toISOString(),
    wines: nextWines,
    producers: nextProducers,
    slots: nextSlots,
    unplaced: buildUnplacedBottles(nextWines, nextSlots),
  };
}

function normWineKey(value: string): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normFormatGroup(value: string): string {
  const n = normWineKey(value);
  if (n.includes('magnum') || n.includes('150')) return 'magnum';
  if (n.includes('jeroboam') || n.includes('300')) return 'jeroboam';
  if (n.includes('demi') || n.includes('375') || n.includes('37 5')) return 'demi';
  return '75cl';
}

/**
 * Find an existing wine matching name, vintage, color and format bucket
 * so adding/restocking can increment stock rather than creating a duplicate entry.
 */
export function findDuplicateWine(
  wines: Wine[],
  candidate: Pick<Wine, 'nom' | 'millesime' | 'couleur' | 'formatBouteille' | 'idVin'>
): Wine | null {
  const targetName = normWineKey(candidate.nom);
  if (!targetName) return null;
  const targetFormat = normFormatGroup(candidate.formatBouteille);

  return (
    wines.find((w) => {
      if (candidate.idVin && w.idVin === candidate.idVin) return false;
      if (normWineKey(w.nom) !== targetName) return false;
      if ((w.millesime ?? null) !== (candidate.millesime ?? null)) return false;
      if (w.couleur !== candidate.couleur) return false;
      if (normFormatGroup(w.formatBouteille) !== targetFormat) return false;
      return true;
    }) ?? null
  );
}

/**
 * Increment stock for an existing wine (+1 / rachat), optionally placing new bottles into target slots.
 */
export function restockWine(
  data: CellarData,
  idVin: string,
  addCount: number,
  targetSlots: SlotCoord[] = []
): { data: CellarData; addedSlotsCount: number } {
  const qty = Math.max(1, Math.round(addCount));
  const wine = data.wines.find((w) => w.idVin === idVin);
  if (!wine) return { data, addedSlotsCount: 0 };

  const nextSlots = [...data.slots];
  const seen = new Set<string>();
  let addedSlotsCount = 0;

  for (const s of targetSlots) {
    if (addedSlotsCount >= qty) break;
    const key = `${s.zoneName}::${s.ligne}::${s.colonne}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const occupied = nextSlots.some(
      (existing) =>
        existing.zoneName === s.zoneName &&
        existing.ligne === s.ligne &&
        existing.colonne === s.colonne
    );
    if (!occupied) {
      nextSlots.push({
        zoneName: s.zoneName,
        ligne: s.ligne,
        colonne: s.colonne,
        idVin: wine.idVin,
        nomDuVin: wine.nom,
        millesime: wine.millesime,
      });
      addedSlotsCount++;
    }
  }

  const placedCount = nextSlots.filter((s) => s.idVin === idVin).length;
  const nextWines = data.wines.map((w) =>
    w.idVin === idVin
      ? {
          ...w,
          stock: Math.max(w.stock + qty, placedCount),
          stockEnCave: placedCount,
        }
      : w
  );

  return {
    addedSlotsCount,
    data: {
      ...data,
      updatedAt: new Date().toISOString(),
      wines: nextWines,
      slots: nextSlots,
      unplaced: buildUnplacedBottles(nextWines, nextSlots),
    },
  };
}

/**
 * Parse a "Zone · L1 C2" string back to slot coordinates when originalSlot isn't stored.
 */
function parseEmplacementCoord(emplacement?: string): SlotCoord | undefined {
  if (!emplacement) return undefined;
  const match = emplacement.match(/^(.+?)\s*·\s*L(\d+)\s*C(\d+)$/i);
  if (!match) return undefined;
  return {
    zoneName: match[1].trim(),
    ligne: Number(match[2]),
    colonne: Number(match[3]),
  };
}

/**
 * Undo a consumed entry: increments wine stock (or recreates a minimal reference if deleted),
 * places the bottle back into its original cubby if still available (otherwise "À placer"),
 * and removes the entry from consumed history.
 */
export function restoreConsumedEntry(
  data: CellarData,
  entryId: string
): { data: CellarData; restoredTo?: SlotCoord; placedUnplaced: boolean } {
  const entry = data.consumed.find((c) => c.id === entryId);
  if (!entry) return { data, placedUnplaced: false };

  let nextWines = [...data.wines];
  let wine = nextWines.find((w) => w.idVin === entry.idVin);
  if (!wine) {
    wine = {
      idVin: entry.idVin,
      idContact: '',
      nom: entry.nomDuVin,
      millesime: entry.millesime,
      couleur: entry.couleur,
      stock: 0,
      stockEnCave: 0,
      producteur: entry.producteur,
      pays: '',
      region: entry.region,
      appellation: entry.appellation,
      cepages: '',
      formatBouteille: '75 cl',
      classement: '',
      cuvee: '',
      degreAlcool: null,
      reference: '',
      tags: '',
      apogee: '',
      tempService: '',
      estimation: null,
      note: null,
      commentaires: '',
      idDocument: '',
      idDocumentCouverture: '',
    };
    nextWines = [wine, ...nextWines];
  }

  const candidateSlot = entry.originalSlot ?? parseEmplacementCoord(entry.emplacement);
  const nextSlots = [...data.slots];
  let restoredTo: SlotCoord | undefined;

  if (candidateSlot) {
    const zoneExists = data.zones.find((z) => z.nom === candidateSlot.zoneName);
    const inBounds =
      zoneExists &&
      candidateSlot.ligne >= 1 &&
      candidateSlot.ligne <= zoneExists.lignes &&
      candidateSlot.colonne >= 1 &&
      candidateSlot.colonne <= zoneExists.colonnes;
    const occupied = nextSlots.some(
      (s) =>
        s.zoneName === candidateSlot.zoneName &&
        s.ligne === candidateSlot.ligne &&
        s.colonne === candidateSlot.colonne
    );
    if (inBounds && !occupied) {
      nextSlots.push({
        zoneName: candidateSlot.zoneName,
        ligne: candidateSlot.ligne,
        colonne: candidateSlot.colonne,
        idVin: wine.idVin,
        nomDuVin: wine.nom,
        millesime: wine.millesime,
      });
      restoredTo = candidateSlot;
    }
  }

  const placedCount = nextSlots.filter((s) => s.idVin === wine!.idVin).length;
  nextWines = nextWines.map((w) =>
    w.idVin === wine!.idVin
      ? {
          ...w,
          stock: Math.max(w.stock + 1, placedCount),
          stockEnCave: placedCount,
        }
      : w
  );

  const nextConsumed = data.consumed.filter((c) => c.id !== entryId);
  return {
    restoredTo,
    placedUnplaced: !restoredTo,
    data: {
      ...data,
      updatedAt: new Date().toISOString(),
      wines: nextWines,
      slots: nextSlots,
      unplaced: buildUnplacedBottles(nextWines, nextSlots),
      consumed: nextConsumed,
    },
  };
}

/**
 * Update tasting note or score (/20) on an archived consumed entry.
 */
export function updateConsumedEntry(
  data: CellarData,
  entryId: string,
  patch: { noteDegustation?: string; noteDegustationScore?: number | null }
): CellarData {
  const nextConsumed = data.consumed.map((entry) => {
    if (entry.id !== entryId) return entry;
    const nextNote =
      patch.noteDegustation !== undefined
        ? patch.noteDegustation.trim() || undefined
        : entry.noteDegustation;
    const nextScore =
      patch.noteDegustationScore !== undefined
        ? patch.noteDegustationScore === null
          ? null
          : Math.max(0, Math.min(20, Math.round(patch.noteDegustationScore * 2) / 2))
        : entry.noteDegustationScore;
    return {
      ...entry,
      noteDegustation: nextNote,
      noteDegustationScore: nextScore,
    };
  });

  return {
    ...data,
    updatedAt: new Date().toISOString(),
    consumed: nextConsumed,
  };
}

/**
 * Remove a wine reference completely along with its placed slots & unplaced entries.
 */
export function deleteWineReference(data: CellarData, idVin: string): CellarData {
  const nextWines = data.wines.filter((w) => w.idVin !== idVin);
  const nextSlots = data.slots.filter((s) => s.idVin !== idVin);
  return {
    ...data,
    updatedAt: new Date().toISOString(),
    wines: nextWines,
    slots: nextSlots,
    unplaced: buildUnplacedBottles(nextWines, nextSlots),
  };
}

/**
 * Create or update a cellar zone (renaming keeps slots attached).
 */
export function upsertCellarZone(
  data: CellarData,
  zone: CellarZone,
  previousName?: string
): CellarData {
  const existingIdx = data.zones.findIndex((z) => z.id === zone.id);
  const nextZones =
    existingIdx === -1
      ? [...data.zones, zone]
      : data.zones.map((z) => (z.id === zone.id ? zone : z));

  const nextSlots = previousName && previousName !== zone.nom
    ? data.slots.map((s) => (s.zoneName === previousName ? { ...s, zoneName: zone.nom } : s))
    : data.slots;

  return {
    ...data,
    updatedAt: new Date().toISOString(),
    zones: nextZones,
    slots: nextSlots,
  };
}

/**
 * Delete a cellar zone (any placed bottles become unplaced automatically).
 */
export function deleteCellarZone(data: CellarData, zoneId: string): CellarData {
  const zone = data.zones.find((z) => z.id === zoneId);
  if (!zone) return data;
  const nextZones = data.zones.filter((z) => z.id !== zoneId);
  const nextSlots = data.slots.filter((s) => s.zoneName !== zone.nom);
  const nextWines = data.wines.map((w) => ({
    ...w,
    stockEnCave: nextSlots.filter((s) => s.idVin === w.idVin).length,
  }));
  return {
    ...data,
    updatedAt: new Date().toISOString(),
    zones: nextZones,
    slots: nextSlots,
    wines: nextWines,
    unplaced: buildUnplacedBottles(nextWines, nextSlots),
  };
}

export type GroupingKind = 'row' | 'column' | 'block' | 'connected' | 'partial';

export interface GroupedSlotsResult {
  slots: SlotCoord[];
  isGrouped: boolean;
  kind: GroupingKind;
  label: string;
}

function coordKey(zoneName: string, ligne: number, colonne: number): string {
  return `${zoneName}::${ligne}::${colonne}`;
}

function buildConnectedComponents(
  zone: CellarZone,
  freeGrid: boolean[][]
): Array<Array<{ r: number; c: number }>> {
  const R = zone.lignes;
  const C = zone.colonnes;
  const visited: boolean[][] = Array.from({ length: R }, () => Array(C).fill(false));
  const components: Array<Array<{ r: number; c: number }>> = [];
  const dirs = [
    [0, 1],
    [1, 0],
    [0, -1],
    [-1, 0],
  ];

  for (let r = 0; r < R; r++) {
    for (let c = 0; c < C; c++) {
      if (!freeGrid[r][c] || visited[r][c]) continue;
      const comp: Array<{ r: number; c: number }> = [];
      const queue: Array<{ r: number; c: number }> = [{ r, c }];
      visited[r][c] = true;
      while (queue.length > 0) {
        const cur = queue.shift()!;
        comp.push(cur);
        for (const [dr, dc] of dirs) {
          const nr = cur.r + dr;
          const nc = cur.c + dc;
          if (nr >= 0 && nr < R && nc >= 0 && nc < C && freeGrid[nr][nc] && !visited[nr][nc]) {
            visited[nr][nc] = true;
            queue.push({ r: nr, c: nc });
          }
        }
      }
      components.push(comp);
    }
  }

  return components.sort((a, b) => b.length - a.length);
}

function pickCompactClusterFromComponent(
  zone: CellarZone,
  freeGrid: boolean[][],
  component: Array<{ r: number; c: number }>,
  target: number
): Array<{ r: number; c: number }> {
  const R = zone.lignes;
  const C = zone.colonnes;
  const dirs = [
    [0, 1],
    [1, 0],
    [0, -1],
    [-1, 0],
  ];
  let bestCluster: Array<{ r: number; c: number }> = component.slice(0, target);
  let bestScore = Number.POSITIVE_INFINITY;

  for (const seed of component) {
    const picked: Array<{ r: number; c: number }> = [seed];
    const inCluster = new Set<string>([`${seed.r}:${seed.c}`]);
    const frontier = new Map<string, { r: number; c: number }>();

    const addNeighbors = (cell: { r: number; c: number }) => {
      for (const [dr, dc] of dirs) {
        const nr = cell.r + dr;
        const nc = cell.c + dc;
        const key = `${nr}:${nc}`;
        if (nr >= 0 && nr < R && nc >= 0 && nc < C && freeGrid[nr][nc] && !inCluster.has(key)) {
          frontier.set(key, { r: nr, c: nc });
        }
      }
    };

    addNeighbors(seed);

    while (picked.length < target && frontier.size > 0) {
      let minR = R;
      let maxR = 0;
      let minC = C;
      let maxC = 0;
      let sumR = 0;
      let sumC = 0;
      for (const p of picked) {
        if (p.r < minR) minR = p.r;
        if (p.r > maxR) maxR = p.r;
        if (p.c < minC) minC = p.c;
        if (p.c > maxC) maxC = p.c;
        sumR += p.r;
        sumC += p.c;
      }
      const meanR = sumR / picked.length;
      const meanC = sumC / picked.length;

      let chosenKey = '';
      let chosenCell: { r: number; c: number } | null = null;
      let chosenCost = Number.POSITIVE_INFINITY;

      for (const [k, cand] of frontier.entries()) {
        const nMinR = Math.min(minR, cand.r);
        const nMaxR = Math.max(maxR, cand.r);
        const nMinC = Math.min(minC, cand.c);
        const nMaxC = Math.max(maxC, cand.c);
        const bboxArea = (nMaxR - nMinR + 1) * (nMaxC - nMinC + 1);
        const dist = Math.abs(cand.r - meanR) + Math.abs(cand.c - meanC);
        const cost = bboxArea * 100 + dist * 10 + cand.r * 0.01 + cand.c * 0.001;
        if (cost < chosenCost) {
          chosenCost = cost;
          chosenKey = k;
          chosenCell = cand;
        }
      }

      if (!chosenCell) break;
      frontier.delete(chosenKey);
      inCluster.add(chosenKey);
      picked.push(chosenCell);
      addNeighbors(chosenCell);
    }

    if (picked.length < target) continue;

    let minR = R;
    let maxR = 0;
    let minC = C;
    let maxC = 0;
    for (const p of picked) {
      if (p.r < minR) minR = p.r;
      if (p.r > maxR) maxR = p.r;
      if (p.c < minC) minC = p.c;
      if (p.c > maxC) maxC = p.c;
    }
    const h = maxR - minR + 1;
    const w = maxC - minC + 1;
    const area = h * w;
    const perimeter = 2 * (h + w);
    const score = area * 100 + perimeter * 10 + minR * 0.1 + minC * 0.01;
    if (score < bestScore) {
      bestScore = score;
      bestCluster = picked;
    }
  }

  return bestCluster.sort((a, b) => a.r - b.r || a.c - b.c);
}

/**
 * Finds the most compact, grouped set of `count` free slots in a single casier:
 * 1) Contiguous horizontal run on a single row
 * 2) Contiguous 2D rectangular block (e.g. 2x3 for 6 bottles)
 * 3) Contiguous vertical run in a single column
 * 4) Compact connected cluster (4-directional adjacent slots)
 * 5) Closest multi-group fallback if the casier is fragmented
 */
export function findGroupedFreeSlots(
  zone: CellarZone,
  occupiedKeys: Set<string>,
  count: number
): GroupedSlotsResult {
  const R = zone.lignes;
  const C = zone.colonnes;
  if (count <= 0 || R <= 0 || C <= 0) {
    return { slots: [], isGrouped: false, kind: 'partial', label: 'Aucun emplacement sélectionné' };
  }

  const freeGrid: boolean[][] = [];
  let totalFree = 0;
  for (let r = 0; r < R; r++) {
    const row: boolean[] = [];
    for (let c = 0; c < C; c++) {
      const isFree = !occupiedKeys.has(coordKey(zone.nom, r + 1, c + 1));
      row.push(isFree);
      if (isFree) totalFree++;
    }
    freeGrid.push(row);
  }

  if (totalFree === 0) {
    return { slots: [], isGrouped: false, kind: 'partial', label: 'Aucune place libre dans ce casier' };
  }

  const target = Math.min(count, totalFree);

  if (target === 1) {
    for (let r = 0; r < R; r++) {
      for (let c = 0; c < C; c++) {
        if (freeGrid[r][c]) {
          return {
            slots: [{ zoneName: zone.nom, ligne: r + 1, colonne: c + 1 }],
            isGrouped: true,
            kind: 'row',
            label: `L${r + 1} C${c + 1}`,
          };
        }
      }
    }
  }

  // 1. Contiguous horizontal run on the same row (prefer exact/tightest run length first)
  let bestRowCandidate: { r: number; c: number; waste: number } | null = null;
  for (let r = 0; r < R; r++) {
    let runStart = 0;
    let runLen = 0;
    for (let c = 0; c <= C; c++) {
      if (c < C && freeGrid[r][c]) {
        if (runLen === 0) runStart = c;
        runLen++;
      } else {
        if (runLen >= target) {
          const waste = runLen - target;
          if (!bestRowCandidate || waste < bestRowCandidate.waste) {
            bestRowCandidate = { r, c: runStart, waste };
          }
        }
        runLen = 0;
      }
    }
  }
  if (bestRowCandidate) {
    const slots: SlotCoord[] = [];
    for (let i = 0; i < target; i++) {
      slots.push({
        zoneName: zone.nom,
        ligne: bestRowCandidate.r + 1,
        colonne: bestRowCandidate.c + 1 + i,
      });
    }
    return {
      slots,
      isGrouped: true,
      kind: 'row',
      label: `${target} côte à côte (L${bestRowCandidate.r + 1})`,
    };
  }

  // 2. Compact 2D rectangular block (e.g. 2x3 or 3x2 for 6 bottles)
  const shapes: Array<{ h: number; w: number; waste: number }> = [];
  for (let h = 2; h <= R; h++) {
    for (let w = 2; w <= C; w++) {
      if (h * w >= target) {
        shapes.push({ h, w, waste: h * w - target });
      }
    }
  }
  shapes.sort((a, b) => {
    if (a.waste !== b.waste) return a.waste - b.waste;
    const perimA = a.h + a.w;
    const perimB = b.h + b.w;
    if (perimA !== perimB) return perimA - perimB;
    return b.w - a.w; // prefer wider horizontal shelf grouping
  });

  for (const { h, w } of shapes) {
    if (h * w > target + Math.max(2, Math.ceil(target / 2))) continue;
    for (let r0 = 0; r0 <= R - h; r0++) {
      for (let c0 = 0; c0 <= C - w; c0++) {
        let allFree = true;
        for (let dr = 0; dr < h && allFree; dr++) {
          for (let dc = 0; dc < w; dc++) {
            if (!freeGrid[r0 + dr][c0 + dc]) {
              allFree = false;
              break;
            }
          }
        }
        if (allFree) {
          const slots: SlotCoord[] = [];
          for (let dr = 0; dr < h && slots.length < target; dr++) {
            for (let dc = 0; dc < w && slots.length < target; dc++) {
              slots.push({
                zoneName: zone.nom,
                ligne: r0 + dr + 1,
                colonne: c0 + dc + 1,
              });
            }
          }
          return {
            slots,
            isGrouped: true,
            kind: 'block',
            label: `Bloc ${h}×${w} regroupé`,
          };
        }
      }
    }
  }

  // 3. Contiguous vertical run in the same column
  let bestColCandidate: { r: number; c: number; waste: number } | null = null;
  for (let c = 0; c < C; c++) {
    let runStart = 0;
    let runLen = 0;
    for (let r = 0; r <= R; r++) {
      if (r < R && freeGrid[r][c]) {
        if (runLen === 0) runStart = r;
        runLen++;
      } else {
        if (runLen >= target) {
          const waste = runLen - target;
          if (!bestColCandidate || waste < bestColCandidate.waste) {
            bestColCandidate = { r: runStart, c, waste };
          }
        }
        runLen = 0;
      }
    }
  }
  if (bestColCandidate) {
    const slots: SlotCoord[] = [];
    for (let i = 0; i < target; i++) {
      slots.push({
        zoneName: zone.nom,
        ligne: bestColCandidate.r + 1 + i,
        colonne: bestColCandidate.c + 1,
      });
    }
    return {
      slots,
      isGrouped: true,
      kind: 'column',
      label: `${target} en colonne (C${bestColCandidate.c + 1})`,
    };
  }

  // 4. Connected orthogonal cluster
  const components = buildConnectedComponents(zone, freeGrid);
  const fittingComp = components.find((comp) => comp.length >= target);
  if (fittingComp) {
    const cluster = pickCompactClusterFromComponent(zone, freeGrid, fittingComp, target);
    return {
      slots: cluster.map((p) => ({
        zoneName: zone.nom,
        ligne: p.r + 1,
        colonne: p.c + 1,
      })),
      isGrouped: true,
      kind: 'connected',
      label: `${target} emplacements adjacents`,
    };
  }

  // 5. Fragmented fallback: take largest connected pocket first, then nearest free pockets
  const chosen: Array<{ r: number; c: number }> = [];
  let groupsUsed = 0;
  if (components.length > 0) {
    chosen.push(...components[0]);
    groupsUsed = 1;
    const remainingPool = components.slice(1);
    while (chosen.length < target && remainingPool.length > 0) {
      const meanR = chosen.reduce((s, p) => s + p.r, 0) / chosen.length;
      const meanC = chosen.reduce((s, p) => s + p.c, 0) / chosen.length;
      let bestIdx = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < remainingPool.length; i++) {
        const comp = remainingPool[i];
        const compMeanR = comp.reduce((s, p) => s + p.r, 0) / comp.length;
        const compMeanC = comp.reduce((s, p) => s + p.c, 0) / comp.length;
        const dist = Math.abs(compMeanR - meanR) + Math.abs(compMeanC - meanC);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      const nextComp = remainingPool.splice(bestIdx, 1)[0];
      groupsUsed++;
      const neededNow = target - chosen.length;
      if (nextComp.length <= neededNow) {
        chosen.push(...nextComp);
      } else {
        chosen.push(...pickCompactClusterFromComponent(zone, freeGrid, nextComp, neededNow));
      }
    }
  }

  chosen.sort((a, b) => a.r - b.r || a.c - b.c);
  return {
    slots: chosen.slice(0, target).map((p) => ({
      zoneName: zone.nom,
      ligne: p.r + 1,
      colonne: p.c + 1,
    })),
    isGrouped: target <= 1,
    kind: 'partial',
    label:
      chosen.length < count
        ? `${chosen.length}/${count} places (${groupsUsed} groupe${groupsUsed > 1 ? 's' : ''})`
        : `${chosen.length} places en ${groupsUsed} groupes`,
  };
}

const GROUP_KIND_SCORE: Record<GroupingKind, number> = {
  row: 5,
  block: 4,
  column: 3,
  connected: 2,
  partial: 1,
};

export function findBestZoneForGroupedSlots(
  zones: CellarZone[],
  occupiedKeys: Set<string>,
  count: number,
  preferredZoneName?: string
): { zone: CellarZone | null; result: GroupedSlotsResult } {
  if (zones.length === 0) {
    return {
      zone: null,
      result: { slots: [], isGrouped: false, kind: 'partial', label: 'Aucun casier' },
    };
  }

  const evaluations = zones.map((zone) => ({
    zone,
    result: findGroupedFreeSlots(zone, occupiedKeys, count),
  }));

  evaluations.sort((a, b) => {
    const aFitsAll = a.result.slots.length >= count ? 1 : 0;
    const bFitsAll = b.result.slots.length >= count ? 1 : 0;
    if (aFitsAll !== bFitsAll) return bFitsAll - aFitsAll;

    if (a.result.isGrouped !== b.result.isGrouped) {
      return a.result.isGrouped ? -1 : 1;
    }

    // If both fit all and both are grouped, honor preferredZoneName first when it is grouped
    if (preferredZoneName && aFitsAll && bFitsAll && a.result.isGrouped && b.result.isGrouped) {
      const aPref = a.zone.nom === preferredZoneName ? 1 : 0;
      const bPref = b.zone.nom === preferredZoneName ? 1 : 0;
      if (aPref !== bPref) return bPref - aPref;
    }

    const kindDiff = GROUP_KIND_SCORE[b.result.kind] - GROUP_KIND_SCORE[a.result.kind];
    if (kindDiff !== 0) return kindDiff;

    if (a.result.slots.length !== b.result.slots.length) {
      return b.result.slots.length - a.result.slots.length;
    }

    const aPref = a.zone.nom === preferredZoneName ? 1 : 0;
    const bPref = b.zone.nom === preferredZoneName ? 1 : 0;
    return bPref - aPref;
  });

  return evaluations[0];
}
