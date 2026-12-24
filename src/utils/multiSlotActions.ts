import type { CellarData, CellarSlot, CellarZone, ConsumedEntry } from '../types/cellar';
import { buildUnplacedBottles } from './plocParser';
import { formatSlotCoord, type SlotCoord } from './cellarActions';

export type MultiMoveErrorCode =
  | 'EMPTY_SELECTION'
  | 'ZONE_NOT_FOUND'
  | 'OUT_OF_BOUNDS'
  | 'TARGET_OCCUPIED'
  | 'DUPLICATE_TARGET'
  | 'COUNT_MISMATCH'
  | 'SOURCE_NOT_FOUND'
  | 'INSUFFICIENT_ZONE_CAPACITY'
  | 'INSUFFICIENT_LOCAL_SPACE';

export type MultiMovePlanResult =
  | {
      ok: true;
      strategy: 'shape' | 'row' | 'connected';
      targets: SlotCoord[];
    }
  | {
      ok: false;
      code: MultiMoveErrorCode;
      availableCount: number;
      requiredCount: number;
      message: string;
    };

export type MultiMoveApplyResult =
  | {
      ok: true;
      data: CellarData;
      movedCount: number;
    }
  | {
      ok: false;
      code: MultiMoveErrorCode;
      message: string;
    };

export type MultiRemoveMode = 'consumed' | 'delete';

export interface MultiRemoveResult {
  data: CellarData;
  removedSlots: CellarSlot[];
  mode: MultiRemoveMode;
}

export function multiSlotKey(coord: SlotCoord): string {
  return `${coord.zoneName}::${coord.ligne}::${coord.colonne}`;
}

function sortCoords(coords: SlotCoord[]): SlotCoord[] {
  return [...coords].sort(
    (a, b) =>
      a.zoneName.localeCompare(b.zoneName) || a.ligne - b.ligne || a.colonne - b.colonne
  );
}

/**
 * Count free slots inside `zone`, ignoring any slots in `excludedKeys` (e.g. moving bottles).
 */
export function countZoneFreeSlots(
  zone: CellarZone,
  slots: CellarSlot[],
  excludedKeys: Set<string>
): number {
  let occupied = 0;
  for (const s of slots) {
    if (s.zoneName !== zone.nom) continue;
    if (excludedKeys.has(multiSlotKey(s))) continue;
    occupied++;
  }
  return Math.max(0, zone.lignes * zone.colonnes - occupied);
}

/**
 * Compute target coordinates for moving `sources` to `anchor` in block mode.
 * Strictly refuses the move when there is not enough room in the zone or in the
 * contiguous free pocket around `anchor` (never silently scatters bottles).
 */
export function planMultiBottleMove(
  zones: CellarZone[],
  allSlots: CellarSlot[],
  sources: SlotCoord[],
  anchor: SlotCoord
): MultiMovePlanResult {
  if (sources.length === 0) {
    return {
      ok: false,
      code: 'EMPTY_SELECTION',
      availableCount: 0,
      requiredCount: 0,
      message: 'Aucune bouteille sélectionnée à déplacer.',
    };
  }

  const orderedSources = sortCoords(sources);
  const requiredCount = orderedSources.length;
  const targetZone = zones.find((z) => z.nom === anchor.zoneName);
  if (!targetZone) {
    return {
      ok: false,
      code: 'ZONE_NOT_FOUND',
      availableCount: 0,
      requiredCount,
      message: 'Casier de destination introuvable.',
    };
  }

  if (
    anchor.ligne < 1 ||
    anchor.ligne > targetZone.lignes ||
    anchor.colonne < 1 ||
    anchor.colonne > targetZone.colonnes
  ) {
    return {
      ok: false,
      code: 'OUT_OF_BOUNDS',
      availableCount: 0,
      requiredCount,
      message: 'Emplacement hors des limites du casier.',
    };
  }

  const sourceKeySet = new Set(orderedSources.map(multiSlotKey));
  const occupiedKeys = new Set<string>();
  for (const s of allSlots) {
    const k = multiSlotKey(s);
    if (!sourceKeySet.has(k)) {
      occupiedKeys.add(k);
    }
  }

  const anchorKey = multiSlotKey(anchor);
  if (occupiedKeys.has(anchorKey)) {
    return {
      ok: false,
      code: 'TARGET_OCCUPIED',
      availableCount: 0,
      requiredCount,
      message: 'Cet emplacement est déjà occupé par une autre bouteille.',
    };
  }

  const zoneFreeCount = countZoneFreeSlots(targetZone, allSlots, sourceKeySet);
  if (zoneFreeCount < requiredCount) {
    return {
      ok: false,
      code: 'INSUFFICIENT_ZONE_CAPACITY',
      availableCount: zoneFreeCount,
      requiredCount,
      message: `Impossible de déplacer ${requiredCount} bouteille${requiredCount > 1 ? 's' : ''} dans « ${targetZone.nom} » : seulement ${zoneFreeCount} place${zoneFreeCount > 1 ? 's libres' : ' libre'} disponible${zoneFreeCount > 1 ? 's' : ''}.`,
    };
  }

  if (requiredCount === 1) {
    return {
      ok: true,
      strategy: 'shape',
      targets: [{ zoneName: targetZone.nom, ligne: anchor.ligne, colonne: anchor.colonne }],
    };
  }

  const isFree = (ligne: number, colonne: number): boolean => {
    if (
      ligne < 1 ||
      ligne > targetZone.lignes ||
      colonne < 1 ||
      colonne > targetZone.colonnes
    ) {
      return false;
    }
    return !occupiedKeys.has(multiSlotKey({ zoneName: targetZone.nom, ligne, colonne }));
  };

  // Strategy A: Preserve exact relative shape if all source bottles come from one zone
  const sameSourceZone = orderedSources.every((s) => s.zoneName === orderedSources[0].zoneName);
  if (sameSourceZone) {
    const base = orderedSources[0];
    const shapeTargets: SlotCoord[] = [];
    const seen = new Set<string>();
    let shapeValid = true;
    for (const src of orderedSources) {
      const ligne = anchor.ligne + (src.ligne - base.ligne);
      const colonne = anchor.colonne + (src.colonne - base.colonne);
      const k = multiSlotKey({ zoneName: targetZone.nom, ligne, colonne });
      if (!isFree(ligne, colonne) || seen.has(k)) {
        shapeValid = false;
        break;
      }
      seen.add(k);
      shapeTargets.push({ zoneName: targetZone.nom, ligne, colonne });
    }
    if (shapeValid) {
      return { ok: true, strategy: 'shape', targets: shapeTargets };
    }
  }

  // Strategy B: Contiguous horizontal run containing `anchor`
  let left = anchor.colonne;
  while (left > 1 && isFree(anchor.ligne, left - 1)) left--;
  let right = anchor.colonne;
  while (right < targetZone.colonnes && isFree(anchor.ligne, right + 1)) right++;
  const runLength = right - left + 1;
  if (runLength >= requiredCount) {
    const maxStart = right - requiredCount + 1;
    const startCol = Math.max(left, Math.min(anchor.colonne, maxStart));
    const rowTargets: SlotCoord[] = [];
    for (let i = 0; i < requiredCount; i++) {
      rowTargets.push({ zoneName: targetZone.nom, ligne: anchor.ligne, colonne: startCol + i });
    }
    return { ok: true, strategy: 'row', targets: rowTargets };
  }

  // Strategy C: 4-directional connected cluster touching `anchor` (BFS)
  const visited = new Set<string>([anchorKey]);
  const queue: SlotCoord[] = [{ zoneName: targetZone.nom, ligne: anchor.ligne, colonne: anchor.colonne }];
  const cluster: SlotCoord[] = [];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    cluster.push(cur);
    if (cluster.length >= requiredCount) {
      break;
    }
    const neighbors: Array<[number, number]> = [
      [cur.ligne, cur.colonne + 1],
      [cur.ligne, cur.colonne - 1],
      [cur.ligne + 1, cur.colonne],
      [cur.ligne - 1, cur.colonne],
    ];
    for (const [nr, nc] of neighbors) {
      const nCoord = { zoneName: targetZone.nom, ligne: nr, colonne: nc };
      const nk = multiSlotKey(nCoord);
      if (visited.has(nk) || !isFree(nr, nc)) continue;
      visited.add(nk);
      queue.push(nCoord);
    }
  }

  if (cluster.length >= requiredCount) {
    return { ok: true, strategy: 'connected', targets: cluster.slice(0, requiredCount) };
  }

  return {
    ok: false,
    code: 'INSUFFICIENT_LOCAL_SPACE',
    availableCount: cluster.length,
    requiredCount,
    message: `Impossible de déplacer ${requiredCount} bouteille${requiredCount > 1 ? 's' : ''} ici : seulement ${cluster.length} place${cluster.length > 1 ? 's libres groupées' : ' libre groupée'}. Choisissez une autre zone ou passez en mode « Case par case ».`,
  };
}

/**
 * Atomically move multiple bottles from `sources` to `targets`.
 * Validates every coordinate and rejects the entire move if any conflict or capacity error occurs.
 */
export function moveMultipleBottleSlots(
  data: CellarData,
  sources: SlotCoord[],
  targets: SlotCoord[]
): MultiMoveApplyResult {
  if (sources.length === 0) {
    return { ok: false, code: 'EMPTY_SELECTION', message: 'Aucune bouteille sélectionnée.' };
  }
  if (sources.length !== targets.length) {
    return {
      ok: false,
      code: 'COUNT_MISMATCH',
      message: `Sélectionnez exactement ${sources.length} emplacement${sources.length > 1 ? 's libres' : ' libre'} (${targets.length} choisi${targets.length > 1 ? 's' : ''}).`,
    };
  }

  const zoneByName = new Map(data.zones.map((z) => [z.nom, z]));
  const slotIdxByKey = new Map<string, number>();
  data.slots.forEach((s, i) => slotIdxByKey.set(multiSlotKey(s), i));

  const sourceKeySet = new Set<string>();
  const movingEntries: Array<{ slot: CellarSlot; sourceIdx: number; target: SlotCoord }> = [];

  for (let i = 0; i < sources.length; i++) {
    const src = sources[i];
    const srcKey = multiSlotKey(src);
    if (sourceKeySet.has(srcKey)) {
      return { ok: false, code: 'SOURCE_NOT_FOUND', message: 'Sélection source invalide.' };
    }
    const sourceIdx = slotIdxByKey.get(srcKey);
    if (sourceIdx === undefined) {
      return { ok: false, code: 'SOURCE_NOT_FOUND', message: 'Une bouteille sélectionnée est introuvable.' };
    }
    sourceKeySet.add(srcKey);
    movingEntries.push({
      slot: data.slots[sourceIdx],
      sourceIdx,
      target: targets[i],
    });
  }

  const targetKeySet = new Set<string>();
  for (const entry of movingEntries) {
    const { target } = entry;
    const zone = zoneByName.get(target.zoneName);
    if (!zone) {
      return { ok: false, code: 'ZONE_NOT_FOUND', message: 'Casier de destination introuvable.' };
    }
    if (
      target.ligne < 1 ||
      target.ligne > zone.lignes ||
      target.colonne < 1 ||
      target.colonne > zone.colonnes
    ) {
      return { ok: false, code: 'OUT_OF_BOUNDS', message: 'Un emplacement cible est hors limites.' };
    }
    const tk = multiSlotKey(target);
    if (targetKeySet.has(tk)) {
      return { ok: false, code: 'DUPLICATE_TARGET', message: 'Deux bouteilles ne peuvent pas occuper la même case.' };
    }
    if (slotIdxByKey.has(tk) && !sourceKeySet.has(tk)) {
      return {
        ok: false,
        code: 'TARGET_OCCUPIED',
        message: 'Un emplacement de destination est déjà occupé par une autre bouteille.',
      };
    }
    targetKeySet.add(tk);
  }

  const nextSlots = [...data.slots];
  for (const entry of movingEntries) {
    nextSlots[entry.sourceIdx] = {
      ...entry.slot,
      zoneName: entry.target.zoneName,
      ligne: entry.target.ligne,
      colonne: entry.target.colonne,
    };
  }

  return {
    ok: true,
    movedCount: movingEntries.length,
    data: {
      ...data,
      updatedAt: new Date().toISOString(),
      slots: nextSlots,
    },
  };
}

/**
 * Remove multiple selected cellar slots atomically.
 * - `mode: 'consumed'`: decrements stock and logs each bottle in tasting history (`consumed`).
 * - `mode: 'delete'`: decrements stock without adding tasting history entries.
 */
export function removeMultipleSlots(
  data: CellarData,
  coords: SlotCoord[],
  mode: MultiRemoveMode = 'consumed'
): MultiRemoveResult {
  if (coords.length === 0) {
    return { data, removedSlots: [], mode };
  }

  const keysToRemove = new Set(coords.map(multiSlotKey));
  const removedSlots: CellarSlot[] = [];
  const nextSlots: CellarSlot[] = [];

  for (const s of data.slots) {
    if (keysToRemove.has(multiSlotKey(s))) {
      removedSlots.push(s);
    } else {
      nextSlots.push(s);
    }
  }

  if (removedSlots.length === 0) {
    return { data, removedSlots: [], mode };
  }

  const removedCountByWine = new Map<string, number>();
  for (const rs of removedSlots) {
    removedCountByWine.set(rs.idVin, (removedCountByWine.get(rs.idVin) ?? 0) + 1);
  }

  const wineById = new Map(data.wines.map((w) => [w.idVin, w]));
  const nextWines = data.wines.map((w) => {
    const dec = removedCountByWine.get(w.idVin);
    if (!dec) return w;
    const placedCount = nextSlots.filter((s) => s.idVin === w.idVin).length;
    return {
      ...w,
      stock: Math.max(0, w.stock - dec),
      stockEnCave: placedCount,
    };
  });

  const nowIso = new Date().toISOString();
  const newConsumedEntries: ConsumedEntry[] =
    mode === 'consumed'
      ? removedSlots.map((rs, idx) => {
          const w = wineById.get(rs.idVin);
          return {
            id: `cons-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
            idVin: rs.idVin,
            nomDuVin: w?.nom ?? rs.nomDuVin,
            producteur: w?.producteur ?? '',
            millesime: w?.millesime ?? rs.millesime,
            couleur: w?.couleur ?? 'Rouge',
            appellation: w?.appellation ?? '',
            region: w?.region ?? '',
            dateConsommation: nowIso,
            emplacement: formatSlotCoord(rs.zoneName, rs.ligne, rs.colonne),
            originalSlot: {
              zoneName: rs.zoneName,
              ligne: rs.ligne,
              colonne: rs.colonne,
            },
          };
        })
      : [];

  return {
    removedSlots,
    mode,
    data: {
      ...data,
      updatedAt: nowIso,
      wines: nextWines,
      slots: nextSlots,
      unplaced: buildUnplacedBottles(nextWines, nextSlots),
      consumed:
        newConsumedEntries.length > 0
          ? [...newConsumedEntries, ...data.consumed]
          : data.consumed,
    },
  };
}
