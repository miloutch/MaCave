import type { CellarData, CellarSlot, CellarZone, Wine } from '../types/cellar';
import {
  findBestZoneForGroupedSlots,
  findDuplicateWine,
  findGroupedFreeSlots,
  restockWine,
  upsertWine,
  type SlotCoord,
} from './cellarActions';

export interface BatchAllocationItem {
  id: string;
  quantity: number;
  preferredZoneName?: string;
  manualLocked?: boolean;
  manualSlots?: SlotCoord[];
}

export interface BatchAllocationResult {
  zoneName: string;
  slots: SlotCoord[];
  isGrouped: boolean;
  label: string;
  overflowCount: number;
}

export interface BatchSaveEntry {
  wine: Wine;
  selectedSlots: SlotCoord[];
  existingWineId?: string;
}

export interface BatchSaveSummary {
  data: CellarData;
  totalBottlesAdded: number;
  totalPlaced: number;
  totalUnplaced: number;
  wineReferencesAffected: number;
  firstPlacedZoneName: string | null;
  highlightedWineIds: string[];
}

export function batchSlotKey(s: SlotCoord): string {
  return `${s.zoneName}::${s.ligne}::${s.colonne}`;
}

/**
 * Deterministically allocate non-overlapping grouped free cellar slots for 1..N batch items.
 * - First reserves any manually locked slots (skipping slots already occupied in the cellar
 *   or already claimed by an earlier locked item in the same batch).
 * - Then auto-allocates remaining items using `findBestZoneForGroupedSlots` (or the user's
 *   explicit `preferredZoneName` if that zone still has enough free space), spilling over to
 *   additional zones when one casier cannot hold the entire quantity.
 */
export function allocateBatchSlots(
  zones: CellarZone[],
  existingSlots: CellarSlot[],
  items: BatchAllocationItem[],
  defaultZoneName?: string
): Map<string, BatchAllocationResult> {
  const results = new Map<string, BatchAllocationResult>();
  const occupiedKeys = new Set<string>(existingSlots.map(batchSlotKey));
  const zoneByName = new Map(zones.map((z) => [z.nom, z]));

  // Pass 1: Honor manually locked selections first so auto items route around them.
  for (const item of items) {
    if (!item.manualLocked) continue;
    const qty = Math.max(1, Math.round(item.quantity));
    const validManual: SlotCoord[] = [];
    for (const s of item.manualSlots ?? []) {
      if (validManual.length >= qty) break;
      const zone = zoneByName.get(s.zoneName);
      if (!zone) continue;
      if (s.ligne < 1 || s.ligne > zone.lignes || s.colonne < 1 || s.colonne > zone.colonnes) {
        continue;
      }
      const key = batchSlotKey(s);
      if (occupiedKeys.has(key)) continue;
      occupiedKeys.add(key);
      validManual.push({ zoneName: s.zoneName, ligne: s.ligne, colonne: s.colonne });
    }
    const zoneName =
      validManual[0]?.zoneName ||
      item.preferredZoneName ||
      defaultZoneName ||
      zones[0]?.nom ||
      '';
    const overflowCount = Math.max(0, qty - validManual.length);
    results.set(item.id, {
      zoneName,
      slots: validManual,
      isGrouped: false,
      label:
        validManual.length === 0
          ? 'Aucun emplacement sélectionné'
          : overflowCount > 0
            ? `${validManual.length}/${qty} places choisies`
            : `${validManual.length} place${validManual.length > 1 ? 's' : ''} choisie${validManual.length > 1 ? 's' : ''}`,
      overflowCount,
    });
  }

  // Pass 2: Auto-allocate unlocked items sequentially so no two wines ever overlap.
  for (const item of items) {
    if (item.manualLocked) continue;
    const qty = Math.max(1, Math.round(item.quantity));
    const preferredZone = item.preferredZoneName || defaultZoneName || zones[0]?.nom || '';

    if (zones.length === 0) {
      results.set(item.id, {
        zoneName: '',
        slots: [],
        isGrouped: false,
        label: 'Aucun casier',
        overflowCount: qty,
      });
      continue;
    }

    const best = findBestZoneForGroupedSlots(zones, occupiedKeys, qty, preferredZone);
    const chosenSlots: SlotCoord[] = [...best.result.slots];
    for (const s of chosenSlots) {
      occupiedKeys.add(batchSlotKey(s));
    }

    let label = best.result.label;
    let isGrouped = best.result.isGrouped;

    // If a single zone could not fit all bottles, spill over into remaining zones.
    if (chosenSlots.length < qty) {
      const spilledZones = new Set<string>(chosenSlots.map((s) => s.zoneName));
      let remaining = qty - chosenSlots.length;
      const otherZones = zones.filter((z) => z.nom !== best.zone?.nom);
      for (const z of otherZones) {
        if (remaining <= 0) break;
        const extra = findGroupedFreeSlots(z, occupiedKeys, remaining);
        if (extra.slots.length > 0) {
          for (const s of extra.slots) {
            occupiedKeys.add(batchSlotKey(s));
            chosenSlots.push(s);
          }
          spilledZones.add(z.nom);
          remaining = qty - chosenSlots.length;
          isGrouped = false;
        }
      }
      if (spilledZones.size > 1) {
        label = `${chosenSlots.length}/${qty} places sur ${spilledZones.size} casiers`;
      } else if (chosenSlots.length < qty) {
        label =
          chosenSlots.length === 0
            ? 'Casiers pleins'
            : `${chosenSlots.length}/${qty} place${chosenSlots.length > 1 ? 's' : ''} libre${chosenSlots.length > 1 ? 's' : ''}`;
      }
    }

    const zoneName =
      chosenSlots[0]?.zoneName || best.zone?.nom || preferredZone || zones[0]?.nom || '';

    results.set(item.id, {
      zoneName,
      slots: chosenSlots,
      isGrouped,
      label,
      overflowCount: Math.max(0, qty - chosenSlots.length),
    });
  }

  return results;
}

/**
 * Apply a scanned batch atomically in a single CellarData update:
 * - Prevents duplicate coordinates inside the batch.
 * - Restocks existing references when `existingWineId` is provided (or when an earlier
 *   entry in the same batch created an identical wine reference).
 */
export function applyBatchScanToCellar(
  cellar: CellarData,
  entries: BatchSaveEntry[]
): BatchSaveSummary {
  let nextData = cellar;
  let totalBottlesAdded = 0;
  let totalPlaced = 0;
  let firstPlacedZoneName: string | null = null;
  const affectedIds = new Set<string>();
  const usedCoords = new Set<string>(nextData.slots.map(batchSlotKey));

  for (const entry of entries) {
    const qty = Math.max(1, Math.round(entry.wine.stock || 1));
    const uniqueSlots: SlotCoord[] = [];
    for (const s of entry.selectedSlots) {
      if (uniqueSlots.length >= qty) break;
      const key = batchSlotKey(s);
      if (usedCoords.has(key)) continue;
      usedCoords.add(key);
      uniqueSlots.push(s);
    }

    // Match explicit existingWineId or a wine created earlier in the same batch.
    const explicitExisting = entry.existingWineId
      ? nextData.wines.find((w) => w.idVin === entry.existingWineId)
      : null;
    const sameBatchDuplicate =
      !explicitExisting && !entry.existingWineId
        ? findDuplicateWine(
            nextData.wines.filter((w) => affectedIds.has(w.idVin)),
            entry.wine
          )
        : null;
    const mergeTarget = explicitExisting ?? sameBatchDuplicate;

    if (mergeTarget) {
      const restocked = restockWine(nextData, mergeTarget.idVin, qty, uniqueSlots);
      nextData = restocked.data;
      totalBottlesAdded += qty;
      totalPlaced += restocked.addedSlotsCount;
      affectedIds.add(mergeTarget.idVin);
      if (!firstPlacedZoneName && uniqueSlots[0]?.zoneName) {
        firstPlacedZoneName = uniqueSlots[0].zoneName;
      }
      continue;
    }

    const wineToInsert: Wine = {
      ...entry.wine,
      stock: qty,
      stockEnCave: uniqueSlots.length,
    };
    nextData = upsertWine(nextData, wineToInsert, uniqueSlots);
    totalBottlesAdded += qty;
    totalPlaced += uniqueSlots.length;
    affectedIds.add(wineToInsert.idVin);
    if (!firstPlacedZoneName && uniqueSlots[0]?.zoneName) {
      firstPlacedZoneName = uniqueSlots[0].zoneName;
    }
  }

  return {
    data: nextData,
    totalBottlesAdded,
    totalPlaced,
    totalUnplaced: Math.max(0, totalBottlesAdded - totalPlaced),
    wineReferencesAffected: affectedIds.size,
    firstPlacedZoneName,
    highlightedWineIds: Array.from(affectedIds),
  };
}
