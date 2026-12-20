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

  let removedSlot: CellarSlot | undefined;
  const nextSlots = [...data.slots];

  if (slotToRemove) {
    const idx = nextSlots.findIndex(
      (s) =>
        s.zoneName === slotToRemove.zoneName &&
        s.ligne === slotToRemove.ligne &&
        s.colonne === slotToRemove.colonne &&
        s.idVin === idVin
    );
    if (idx !== -1) {
      removedSlot = nextSlots[idx];
      nextSlots.splice(idx, 1);
    }
  } else {
    // Check if there is an unplaced bottle first to avoid disturbing placed layout needlessly
    const unplacedIdx = data.unplaced.findIndex((u) => u.idVin === idVin);
    if (unplacedIdx === -1) {
      const idx = nextSlots.findIndex((s) => s.idVin === idVin);
      if (idx !== -1) {
        removedSlot = nextSlots[idx];
        nextSlots.splice(idx, 1);
      }
    }
  }

  const nextWines = data.wines.map((w) => {
    if (w.idVin !== idVin) return w;
    const placedCount = nextSlots.filter((s) => s.idVin === idVin).length;
    return {
      ...w,
      stock: Math.max(0, w.stock - 1),
      stockEnCave: placedCount,
    };
  });

  const entry: ConsumedEntry = {
    id: `cons-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    idVin: wine.idVin,
    nomDuVin: wine.nom,
    producteur: wine.producteur,
    millesime: wine.millesime,
    couleur: wine.couleur,
    appellation: wine.appellation,
    region: wine.region,
    dateConsommation: new Date().toISOString(),
    emplacement: removedSlot
      ? formatSlotCoord(removedSlot.zoneName, removedSlot.ligne, removedSlot.colonne)
      : 'Hors plan / À placer',
  };

  const nextUnplaced = buildUnplacedBottles(nextWines, nextSlots);

  return {
    removedSlot,
    data: {
      ...data,
      updatedAt: new Date().toISOString(),
      wines: nextWines,
      slots: nextSlots,
      unplaced: nextUnplaced,
      consumed: [entry, ...data.consumed],
    },
  };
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

/**
 * Save a new or edited wine, optionally placing 1 bottle directly into a target slot.
 */
export function upsertWine(
  data: CellarData,
  wine: Wine,
  targetSlot?: { zoneName: string; ligne: number; colonne: number }
): CellarData {
  const exists = data.wines.some((w) => w.idVin === wine.idVin);
  let nextSlots = [...data.slots];

  // Keep existing slot labels synchronized
  nextSlots = nextSlots.map((s) =>
    s.idVin === wine.idVin
      ? { ...s, nomDuVin: wine.nom, millesime: wine.millesime }
      : s
  );

  // Place into target slot if requested and empty
  if (targetSlot) {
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
    }
  }

  const placedCount = nextSlots.filter((s) => s.idVin === wine.idVin).length;
  const normalizedWine: Wine = {
    ...wine,
    stock: Math.max(wine.stock, targetSlot ? placedCount : wine.stock),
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
