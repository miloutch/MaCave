import { memo, useState, useMemo, useEffect, useRef, type RefObject } from 'react';
import {
  Plus,
  Settings2,
  ArrowRightLeft,
  X,
  Package,
  MapPin,
  LayoutGrid,
  CircleDot,
  Thermometer,
  AlertTriangle,
  AlertCircle,
  CheckSquare,
  Check,
  Trash2,
} from 'lucide-react';
import type { CellarSlot, CellarZone, UnplacedBottle, Wine } from '../types/cellar';
import { getMaturityStatus, MATURITY_LABELS } from '../utils/plocParser';
import { WINE_COLORS, WINE_COLOR_TOKENS } from '../utils/wineTheme';
import { getBottleFormatBadge } from '../utils/winePhoto';
import { WineBottleThumb } from './WineBottleThumb';
import { RackBottleVisual } from './RackBottleVisual';

import { multiSlotKey } from '../utils/multiSlotActions';

export type CaveViewMode = 'rack' | 'grid';

interface CaveViewProps {
  zones: CellarZone[];
  slots: CellarSlot[];
  winesById: Map<string, Wine>;
  unplaced: UnplacedBottle[];
  activeZoneName: string;
  viewMode: CaveViewMode;
  highlightedWineId: string | null;
  movingSlot: CellarSlot | null;
  placingUnplacedId: string | null;
  selectionMode: boolean;
  selectedSlotKeys: Set<string>;
  movingMultiSlots: CellarSlot[];
  multiMoveMode: 'block' | 'manual';
  multiMoveTargetKeys: Set<string>;
  multiMoveError: string;
  onChangeViewMode: (mode: CaveViewMode) => void;
  onSelectZone: (zoneName: string) => void;
  onOpenNewZone: () => void;
  onOpenEditZone: (zone: CellarZone) => void;
  onClickOccupiedSlot: (slot: CellarSlot) => void;
  onLongPressOccupiedSlot: (slot: CellarSlot) => void;
  onClickEmptySlot: (zoneName: string, ligne: number, colonne: number) => void;
  onCancelMove: () => void;
  onStartPlaceUnplaced: (unplacedId: string) => void;
  onCancelPlaceUnplaced: () => void;
  onClearHighlight: () => void;
  onToggleSelectionMode: () => void;
  onClearSelection: () => void;
  onStartMultiMove: () => void;
  onChangeMultiMoveMode: (mode: 'block' | 'manual') => void;
  onConfirmManualMultiMove: () => void;
  onRequestMultiRemove: () => void;
}

const LONG_PRESS_DURATION_MS = 450;
const LONG_PRESS_MOVE_TOLERANCE_PX = 10;

function useSlotLongPress(onLongPress: (slot: CellarSlot) => void) {
  const timerRef = useRef<number | null>(null);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);
  const triggeredRef = useRef(false);

  const cancel = useMemo(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      startPosRef.current = null;
    },
    []
  );

  useEffect(() => cancel, [cancel]);

  return useMemo(
    () => ({
      onPointerDown: (e: React.PointerEvent<HTMLButtonElement>, slot: CellarSlot) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        triggeredRef.current = false;
        cancel();
        startPosRef.current = { x: e.clientX, y: e.clientY };
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          triggeredRef.current = true;
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            try {
              navigator.vibrate(18);
            } catch {
              // Ignore vibration errors on restricted browsers
            }
          }
          onLongPress(slot);
        }, LONG_PRESS_DURATION_MS);
      },
      onPointerMove: (e: React.PointerEvent<HTMLButtonElement>) => {
        if (!startPosRef.current || timerRef.current === null) return;
        const dx = e.clientX - startPosRef.current.x;
        const dy = e.clientY - startPosRef.current.y;
        if (dx * dx + dy * dy > LONG_PRESS_MOVE_TOLERANCE_PX * LONG_PRESS_MOVE_TOLERANCE_PX) {
          cancel();
        }
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onPointerLeave: cancel,
      onContextMenu: (e: React.MouseEvent<HTMLButtonElement>) => {
        e.preventDefault();
      },
      consumeTriggeredClick: () => {
        if (triggeredRef.current) {
          triggeredRef.current = false;
          return true;
        }
        return false;
      },
    }),
    [onLongPress, cancel]
  );
}

const MATURITY_PREVIEW_PRIORITY: Record<string, number> = {
  past: 0,
  to_drink: 1,
  peak: 2,
  wait: 3,
  unknown: 4,
};

interface CaveRackGridProps {
  activeZone: CellarZone;
  zoneSlotsMap: Map<string, CellarSlot>;
  winesById: Map<string, Wine>;
  highlightedWineId: string | null;
  firstHighlightedSlot: CellarSlot | null;
  isSpotlightActive: boolean;
  isRelocatingMode: boolean;
  movingSlot: CellarSlot | null;
  selectionMode: boolean;
  selectedSlotKeys: Set<string>;
  movingMultiKeys: Set<string>;
  multiMoveTargetKeys: Set<string>;
  firstHighlightedRef: RefObject<HTMLButtonElement | null>;
  onClickOccupiedSlot: (slot: CellarSlot) => void;
  onLongPressOccupiedSlot: (slot: CellarSlot) => void;
  onClickEmptySlot: (zoneName: string, ligne: number, colonne: number) => void;
  onHoverSlot: (slot: CellarSlot) => void;
}

const PAST_MATURITY_RING_STYLE = {
  boxShadow: '0 0 0 1.5px rgba(224, 98, 118, 0.92)',
} as const;

const CaveRackGrid = memo(function CaveRackGrid({
  activeZone,
  zoneSlotsMap,
  winesById,
  highlightedWineId,
  firstHighlightedSlot,
  isSpotlightActive,
  isRelocatingMode,
  movingSlot,
  selectionMode,
  selectedSlotKeys,
  movingMultiKeys,
  multiMoveTargetKeys,
  firstHighlightedRef,
  onClickOccupiedSlot,
  onLongPressOccupiedSlot,
  onClickEmptySlot,
  onHoverSlot,
}: CaveRackGridProps) {
  const longPress = useSlotLongPress(onLongPressOccupiedSlot);
  return (
    <div className="rack-cabinet rounded-2xl p-2.5 sm:px-6 sm:py-5 overflow-x-auto">
      <div aria-hidden="true" className="rack-led-bar h-[2.5px] w-full mb-3.5 rounded-full" />
      <div
        className="grid gap-x-1.5 sm:gap-x-2 gap-y-1 mx-auto w-fit min-w-max"
        style={{
          gridTemplateColumns: `18px repeat(${activeZone.colonnes}, clamp(42px, 11.2vw, 58px))`,
        }}
        data-testid="cellar-rack"
      >
        <div />
        {Array.from({ length: activeZone.colonnes }, (_, ci) => (
          <div
            key={`rc-${ci + 1}`}
            className="text-center text-[10px] font-mono tabular-nums text-[#a69a8a] pb-0.5"
          >
            C{ci + 1}
          </div>
        ))}

        {Array.from({ length: activeZone.lignes }, (_, ri) => {
          const ligne = ri + 1;
          return (
            <div key={`rrow-${ligne}`} className="contents">
              <div className="flex items-center justify-center text-[10px] font-mono tabular-nums text-[#a69a8a]">
                L{ligne}
              </div>
              {Array.from({ length: activeZone.colonnes }, (_, ci) => {
                const colonne = ci + 1;
                const slot = zoneSlotsMap.get(`${ligne}:${colonne}`);
                const wine = slot ? winesById.get(slot.idVin) : undefined;

                if (slot && wine) {
                  const maturity = getMaturityStatus(wine.apogee);
                  const fmtBadge = getBottleFormatBadge(wine.formatBouteille);
                  const slotKey = multiSlotKey(slot);
                  const isMultiSelected = selectedSlotKeys.has(slotKey);
                  const isMultiMoving = movingMultiKeys.has(slotKey);
                  const isHighlighted = !selectionMode && !isMultiMoving && highlightedWineId === wine.idVin;
                  const isFirstHighlighted =
                    isHighlighted &&
                    firstHighlightedSlot?.ligne === slot.ligne &&
                    firstHighlightedSlot?.colonne === slot.colonne;
                  const isDimmed = isSpotlightActive && !isHighlighted;
                  const isBeingMoved =
                    isMultiMoving ||
                    (movingSlot?.zoneName === slot.zoneName &&
                      movingSlot.ligne === slot.ligne &&
                      movingSlot.colonne === slot.colonne);

                  return (
                    <div
                      key={`${ligne}:${colonne}`}
                      className="rack-cubby h-[50px] sm:h-[60px] flex items-center justify-center relative"
                    >
                      <span aria-hidden="true" className="rack-cubby-cavity" />
                      <button
                        ref={isFirstHighlighted ? firstHighlightedRef : undefined}
                        type="button"
                        onPointerDown={(e) => longPress.onPointerDown(e, slot)}
                        onPointerMove={longPress.onPointerMove}
                        onPointerUp={longPress.onPointerUp}
                        onPointerCancel={longPress.onPointerCancel}
                        onPointerLeave={longPress.onPointerLeave}
                        onContextMenu={longPress.onContextMenu}
                        onClick={() => {
                          if (longPress.consumeTriggeredClick()) return;
                          onClickOccupiedSlot(slot);
                        }}
                        onMouseEnter={() => onHoverSlot(slot)}
                        onFocus={() => onHoverSlot(slot)}
                        aria-pressed={selectionMode ? isMultiSelected : undefined}
                        aria-label={`${wine.nom} ${wine.millesime ?? ''}${
                          fmtBadge ? ` (${fmtBadge.label})` : ''
                        } (${wine.couleur}), ${activeZone.nom} L${ligne} C${colonne}${
                          isMultiSelected ? ', sélectionné' : ''
                        }${
                          maturity !== 'unknown' ? `, ${MATURITY_LABELS[maturity]}` : ''
                        }`}
                        data-testid={`rack-bottle-${ligne}-${colonne}`}
                        className={`bottle-end relative z-10 w-[41px] h-[41px] sm:w-[50px] sm:h-[50px] rounded-full flex items-center justify-center cursor-pointer select-none [-webkit-touch-callout:none] ${
                          isMultiSelected && !isMultiMoving
                            ? 'ring-2 ring-[#dfb976] scale-105 z-20'
                            : isHighlighted
                              ? 'slot-highlighted scale-110 ring-2 ring-[#e3c994] z-20'
                              : ''
                        } ${isDimmed ? 'opacity-25 scale-[0.9]' : ''} ${
                          isBeingMoved ? 'opacity-35 scale-95 ring-1 ring-[#dfb976]/70' : ''
                        }`}
                        style={
                          isHighlighted || isMultiSelected
                            ? undefined
                            : maturity === 'past'
                              ? PAST_MATURITY_RING_STYLE
                              : undefined
                        }
                      >
                        <RackBottleVisual
                          color={wine.couleur}
                          millesime={wine.millesime}
                          dimmed={isDimmed}
                        />

                        {isMultiSelected && !isMultiMoving ? (
                          <span
                            aria-hidden="true"
                            className="absolute -top-1 -right-1 z-20 w-4 h-4 rounded-full bg-[#dfb976] border border-[#0e0b09] text-[#14110e] flex items-center justify-center"
                          >
                            <Check className="w-2.5 h-2.5 stroke-[3]" />
                          </span>
                        ) : maturity === 'past' ? (
                          <span
                            aria-hidden="true"
                            title="Passé son apogée"
                            className="absolute -top-0.5 -right-0.5 z-20 w-3.5 h-3.5 rounded-full bg-[#c93b52] border border-[#0e0b09] text-[#fff] text-[9px] font-bold flex items-center justify-center leading-none"
                          >
                            !
                          </span>
                        ) : (maturity === 'to_drink' || maturity === 'peak') && (
                          <span
                            aria-hidden="true"
                            className={`absolute -top-0.5 -right-0.5 z-20 w-2.5 h-2.5 rounded-full border border-[#101318] ${
                              maturity === 'to_drink' ? 'bg-[#f0b260]' : 'bg-[#dfb976]'
                            }`}
                          />
                        )}

                        {fmtBadge && (
                          <span
                            aria-hidden="true"
                            title={fmtBadge.label}
                            className="absolute -bottom-0.5 -left-0.5 z-20 min-w-[14px] h-[14px] px-0.5 rounded bg-[#14171d] border border-[#dfb976]/80 text-[#f5f6f8] font-mono text-[8px] font-semibold flex items-center justify-center leading-none"
                          >
                            {fmtBadge.short}
                          </span>
                        )}
                      </button>
                    </div>
                  );
                }

                const emptyKey = multiSlotKey({ zoneName: activeZone.nom, ligne, colonne });
                const isManualTarget = multiMoveTargetKeys.has(emptyKey);

                return (
                  <button
                    key={`${ligne}:${colonne}`}
                    type="button"
                    onClick={() => onClickEmptySlot(activeZone.nom, ligne, colonne)}
                    aria-pressed={isManualTarget || undefined}
                    aria-label={`Emplacement vide ${activeZone.nom} L${ligne} C${colonne}${
                      isManualTarget
                        ? ' — sélectionné comme destination'
                        : isRelocatingMode
                          ? ' — déposer ici'
                          : ' — ajouter un vin'
                    }`}
                    data-testid={`rack-empty-${ligne}-${colonne}`}
                    className={`group h-[50px] sm:h-[60px] flex items-center justify-center cursor-pointer ${
                      isManualTarget
                        ? 'rack-cubby-active ring-1 ring-[#dfb976]'
                        : isRelocatingMode
                          ? 'rack-cubby-active'
                          : 'rack-cubby rack-cubby-empty'
                    }`}
                  >
                    <span aria-hidden="true" className="rack-cubby-cavity" />
                    {isManualTarget ? (
                      <span className="relative z-10 w-5 h-5 rounded-full bg-[#dfb976] text-[#14110e] flex items-center justify-center">
                        <Check className="w-3 h-3 stroke-[3]" aria-hidden="true" />
                      </span>
                    ) : (
                      <Plus
                        className={`relative z-10 w-3.5 h-3.5 transition-opacity ${
                          isRelocatingMode
                            ? 'text-[#dfb976] opacity-95'
                            : selectionMode
                              ? 'opacity-0'
                              : 'text-[#a69a8a] opacity-0 group-hover:opacity-95'
                        }`}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
              <div aria-hidden="true" className="rack-shelf-ledge col-start-2 -col-end-1" />
            </div>
          );
        })}
      </div>
    </div>
  );
});

export const CaveView = memo(function CaveView({
  zones,
  slots,
  winesById,
  unplaced,
  activeZoneName,
  viewMode,
  highlightedWineId,
  movingSlot,
  placingUnplacedId,
  selectionMode,
  selectedSlotKeys,
  movingMultiSlots,
  multiMoveMode,
  multiMoveTargetKeys,
  multiMoveError,
  onChangeViewMode,
  onSelectZone,
  onOpenNewZone,
  onOpenEditZone,
  onClickOccupiedSlot,
  onLongPressOccupiedSlot,
  onClickEmptySlot,
  onCancelMove,
  onStartPlaceUnplaced,
  onCancelPlaceUnplaced,
  onClearHighlight,
  onToggleSelectionMode,
  onClearSelection,
  onStartMultiMove,
  onChangeMultiMoveMode,
  onConfirmManualMultiMove,
  onRequestMultiRemove,
}: CaveViewProps) {
  const [showUnplacedTray, setShowUnplacedTray] = useState(false);
  const [hoveredSlot, setHoveredSlot] = useState<CellarSlot | null>(null);
  const firstHighlightedRef = useRef<HTMLButtonElement | null>(null);
  const gridLongPress = useSlotLongPress(onLongPressOccupiedSlot);

  const activeZone = useMemo(
    () => zones.find((z) => z.nom === activeZoneName) ?? zones[0] ?? null,
    [zones, activeZoneName]
  );

  const zoneSlotsMap = useMemo(() => {
    const map = new Map<string, CellarSlot>();
    if (!activeZone) return map;
    for (const s of slots) {
      if (s.zoneName === activeZone.nom) {
        map.set(`${s.ligne}:${s.colonne}`, s);
      }
    }
    return map;
  }, [slots, activeZone]);

  const zoneCountsMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of slots) {
      map.set(s.zoneName, (map.get(s.zoneName) ?? 0) + 1);
    }
    return map;
  }, [slots]);

  const zoneStats = useMemo(() => {
    if (!activeZone) return { occupied: 0, capacity: 0 };
    return {
      occupied: zoneSlotsMap.size,
      capacity: activeZone.lignes * activeZone.colonnes,
    };
  }, [activeZone, zoneSlotsMap]);

  const highlightedWine = highlightedWineId ? winesById.get(highlightedWineId) ?? null : null;
  const highlightedSlotsAll = useMemo(
    () => (highlightedWineId ? slots.filter((s) => s.idVin === highlightedWineId) : []),
    [slots, highlightedWineId]
  );
  const highlightedZonesSummary = useMemo(() => {
    const map = new Map<string, CellarSlot[]>();
    for (const s of highlightedSlotsAll) {
      const list = map.get(s.zoneName) ?? [];
      list.push(s);
      map.set(s.zoneName, list);
    }
    return Array.from(map.entries()).map(([zoneName, list]) => ({
      zoneName,
      slots: list.sort((a, b) => a.ligne - b.ligne || a.colonne - b.colonne),
    }));
  }, [highlightedSlotsAll]);
  const highlightedSlotsInActiveZone = useMemo(
    () =>
      activeZone
        ? highlightedSlotsAll
            .filter((s) => s.zoneName === activeZone.nom)
            .sort((a, b) => a.ligne - b.ligne || a.colonne - b.colonne)
        : [],
    [highlightedSlotsAll, activeZone]
  );

  const placingItem = placingUnplacedId
    ? unplaced.find((u) => u.id === placingUnplacedId) ?? null
    : null;
  const movingMultiKeys = useMemo(
    () => new Set(movingMultiSlots.map(multiSlotKey)),
    [movingMultiSlots]
  );
  const isRelocatingMode = Boolean(movingSlot || placingItem || movingMultiSlots.length > 0);
  const isSpotlightActive = Boolean(highlightedWine && !isRelocatingMode && !selectionMode);

  // Reset stale hover preview and smoothly scroll the first highlighted bottle into view when jumping from Vins -> Cave
  useEffect(() => {
    setHoveredSlot(null);
    if (!isSpotlightActive) return;
    const timer = window.setTimeout(() => {
      firstHighlightedRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
        inline: 'center',
      });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [isSpotlightActive, highlightedWineId, activeZoneName, viewMode]);

  // Default preview picks the most urgent wine in the rack (past -> to_drink -> peak -> first occupied)
  const defaultPreviewSlot = useMemo(() => {
    if (!activeZone) return null;
    let best: CellarSlot | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (let l = 1; l <= activeZone.lignes; l++) {
      for (let c = 1; c <= activeZone.colonnes; c++) {
        const s = zoneSlotsMap.get(`${l}:${c}`);
        if (!s) continue;
        const w = winesById.get(s.idVin);
        if (!w) continue;
        const mat = getMaturityStatus(w.apogee);
        const score = MATURITY_PREVIEW_PRIORITY[mat] ?? 4;
        if (score < bestScore) {
          bestScore = score;
          best = s;
          if (score === 0) return best;
        }
      }
    }
    return best;
  }, [activeZone, zoneSlotsMap, winesById]);

  const previewSlot =
    hoveredSlot && hoveredSlot.zoneName === activeZone?.nom
      ? hoveredSlot
      : highlightedWine
        ? highlightedSlotsInActiveZone[0] ?? null
        : defaultPreviewSlot;
  const previewWine = previewSlot
    ? winesById.get(previewSlot.idVin) ?? null
    : highlightedWine;
  const previewMaturity = previewWine ? getMaturityStatus(previewWine.apogee) : 'unknown';
  const previewFormatBadge = previewWine ? getBottleFormatBadge(previewWine.formatBouteille) : null;
  const isShowingUrgentDefault =
    !hoveredSlot &&
    !highlightedWine &&
    (previewMaturity === 'past' || previewMaturity === 'to_drink');

  return (
    <div className="space-y-6">
      {/* Calm, airy header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="font-serif text-3xl md:text-[40px] font-medium text-cellar-text tracking-tight leading-none">
            {activeZone ? activeZone.nom : 'Plan de cave'}
          </h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-cellar-muted tabular-nums">
            {activeZone ? (
              <>
                <span className="font-mono text-xs text-cellar-gold font-medium">
                  {zoneStats.occupied} / {zoneStats.capacity}
                </span>
                <span aria-hidden="true" className="hidden sm:inline text-cellar-border">·</span>
                <span className="text-xs sm:text-sm text-cellar-secondary">
                  {activeZone.description || `${activeZone.lignes} × ${activeZone.colonnes} emplacements`}
                </span>
              </>
            ) : (
              <span>Créez un casier ou importez vos données depuis Outils.</span>
            )}
            {unplaced.length > 0 && (
              <>
                <span aria-hidden="true" className="hidden sm:inline text-cellar-border">·</span>
                <button
                  type="button"
                  onClick={() => setShowUnplacedTray((v) => !v)}
                  aria-expanded={showUnplacedTray}
                  className="min-h-[36px] inline-flex items-center gap-1.5 text-xs font-medium text-cellar-gold hover:text-cellar-text transition-colors cursor-pointer"
                >
                  <Package className="w-3.5 h-3.5 text-cellar-gold" aria-hidden="true" />
                  <span>{unplaced.length} à placer</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Right minimalist controls: zone switch + Rack/Grille toggle + manage */}
        <div className="flex flex-wrap items-center gap-2.5">
          {zones.length > 1 && (
            <div className="flex items-center gap-1 p-1 rounded-full bg-cellar-elevated border border-cellar-border overflow-x-auto max-w-full">
              {zones.map((z) => {
                const count = zoneCountsMap.get(z.nom) ?? 0;
                const isActive = activeZone?.id === z.id;
                return (
                  <button
                    key={z.id}
                    type="button"
                    onClick={() => onSelectZone(z.nom)}
                    className={`min-h-[38px] px-3.5 py-1 rounded-full text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                      isActive
                        ? 'bg-cellar-surface text-cellar-text shadow-sm'
                        : 'text-cellar-muted hover:text-cellar-text'
                    }`}
                  >
                    {z.nom} <span className="text-cellar-muted font-mono ml-1">{count}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Rack (default) | Grille segmented toggle */}
          <div
            role="group"
            aria-label="Mode d’affichage de la cave"
            className="flex items-center gap-1 p-1 rounded-full bg-cellar-elevated border border-cellar-border"
          >
            <button
              type="button"
              onClick={() => onChangeViewMode('rack')}
              aria-pressed={viewMode === 'rack'}
              className={`min-h-[38px] px-3.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === 'rack'
                  ? 'bg-cellar-surface text-cellar-gold shadow-sm'
                  : 'text-cellar-muted hover:text-cellar-text'
              }`}
            >
              <CircleDot className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Rack</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeViewMode('grid')}
              aria-pressed={viewMode === 'grid'}
              className={`min-h-[38px] px-3.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === 'grid'
                  ? 'bg-cellar-surface text-cellar-gold shadow-sm'
                  : 'text-cellar-muted hover:text-cellar-text'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Grille</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {activeZone && (
              <button
                type="button"
                onClick={onToggleSelectionMode}
                aria-pressed={selectionMode || movingMultiSlots.length > 0}
                data-testid="toggle-multi-select"
                className={`min-h-[42px] px-3.5 flex items-center gap-1.5 rounded-full border text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  selectionMode || movingMultiSlots.length > 0
                    ? 'border-cellar-gold bg-cellar-gold/15 text-cellar-gold'
                    : 'border-cellar-border bg-cellar-surface hover:bg-cellar-hover text-cellar-text'
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Sélection</span>
              </button>
            )}
            {activeZone && (
              <button
                type="button"
                onClick={() => onOpenEditZone(activeZone)}
                aria-label={`Modifier le casier ${activeZone.nom}`}
                className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-full border border-cellar-border bg-cellar-surface hover:bg-cellar-hover text-cellar-secondary hover:text-cellar-text transition-colors cursor-pointer"
              >
                <Settings2 className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={onOpenNewZone}
              aria-label="Ajouter un nouveau casier"
              className="min-h-[42px] px-3.5 flex items-center gap-1.5 rounded-full border border-cellar-border bg-cellar-surface hover:bg-cellar-hover text-xs font-medium text-cellar-text whitespace-nowrap transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-cellar-gold" aria-hidden="true" />
              <span>Casier</span>
            </button>
          </div>
        </div>
      </div>

      {/* Contextual banners (multi-select / multi-move / move / place / locate) */}
      {movingMultiSlots.length > 0 && (
        <div
          role="status"
          data-testid="multi-move-banner"
          className="space-y-2.5 px-4 py-3 rounded-xl bg-amber-50/90 dark:bg-[#1b1f27] border border-amber-300/80 dark:border-[#dfb976]/55 text-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 text-cellar-text min-w-0">
              <ArrowRightLeft className="w-4 h-4 text-cellar-gold shrink-0" aria-hidden="true" />
              <span>
                Déplacement de <strong className="tabular-nums">{movingMultiSlots.length}</strong> bouteille{movingMultiSlots.length > 1 ? 's' : ''} —{' '}
                {multiMoveMode === 'block'
                  ? 'touchez une case vide pour déposer le groupe.'
                  : `${multiMoveTargetKeys.size} / ${movingMultiSlots.length} case${movingMultiSlots.length > 1 ? 's' : ''} choisie${multiMoveTargetKeys.size > 1 ? 's' : ''}.`}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Mode de dépôt"
                className="flex items-center p-0.5 rounded-full border border-cellar-border bg-cellar-surface"
              >
                <button
                  type="button"
                  onClick={() => onChangeMultiMoveMode('block')}
                  aria-pressed={multiMoveMode === 'block'}
                  className={`min-h-[36px] px-3 rounded-full text-xs font-medium whitespace-nowrap cursor-pointer ${
                    multiMoveMode === 'block'
                      ? 'bg-cellar-gold/20 text-cellar-gold'
                      : 'text-cellar-muted hover:text-cellar-text'
                  }`}
                >
                  Bloc
                </button>
                <button
                  type="button"
                  onClick={() => onChangeMultiMoveMode('manual')}
                  aria-pressed={multiMoveMode === 'manual'}
                  data-testid="multi-move-mode-manual"
                  className={`min-h-[36px] px-3 rounded-full text-xs font-medium whitespace-nowrap cursor-pointer ${
                    multiMoveMode === 'manual'
                      ? 'bg-cellar-gold/20 text-cellar-gold'
                      : 'text-cellar-muted hover:text-cellar-text'
                  }`}
                >
                  Case par case
                </button>
              </div>

              {multiMoveMode === 'manual' && (
                <button
                  type="button"
                  disabled={multiMoveTargetKeys.size !== movingMultiSlots.length}
                  onClick={onConfirmManualMultiMove}
                  data-testid="multi-move-confirm-manual"
                  className="min-h-[36px] px-4 rounded-full bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover text-xs font-medium text-[#fffaf5] disabled:opacity-40 whitespace-nowrap cursor-pointer"
                >
                  Valider ({multiMoveTargetKeys.size}/{movingMultiSlots.length})
                </button>
              )}

              <button
                type="button"
                onClick={onCancelMove}
                className="min-h-[36px] px-3 text-xs font-medium text-cellar-gold hover:text-cellar-text inline-flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Annuler</span>
              </button>
            </div>
          </div>

          {multiMoveError && (
            <div
              role="alert"
              data-testid="multi-move-error"
              className="flex items-start gap-2 rounded-lg border border-[#c93b52]/55 bg-[#c93b52]/10 px-3 py-2 text-xs text-[#9e1c30] dark:text-[#ffb4bf]"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{multiMoveError}</span>
            </div>
          )}
        </div>
      )}

      {selectionMode && movingMultiSlots.length === 0 && (
        <div
          role="status"
          data-testid="multi-select-banner"
          className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2.5 sm:gap-3 px-4 py-3 rounded-xl bg-cellar-surface border border-cellar-gold/55 text-sm shadow-sm dark:shadow-none"
        >
          <div className="flex items-center justify-between gap-2 text-cellar-text min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <CheckSquare className="w-4 h-4 text-cellar-gold shrink-0" aria-hidden="true" />
              <span className="tabular-nums truncate">
                {selectedSlotKeys.size === 0
                  ? 'Touchez les bouteilles à sélectionner.'
                  : `${selectedSlotKeys.size} bouteille${selectedSlotKeys.size > 1 ? 's' : ''} sélectionnée${selectedSlotKeys.size > 1 ? 's' : ''}`}
              </span>
            </div>
            <div className="flex items-center gap-1 sm:hidden shrink-0">
              {selectedSlotKeys.size > 0 && (
                <button
                  type="button"
                  onClick={onClearSelection}
                  className="min-h-[34px] px-2.5 rounded-full text-xs text-cellar-muted hover:text-cellar-text cursor-pointer"
                >
                  Effacer
                </button>
              )}
              <button
                type="button"
                onClick={onToggleSelectionMode}
                aria-label="Quitter la sélection"
                className="min-h-[36px] min-w-[36px] rounded-full hover:bg-cellar-elevated text-cellar-muted hover:text-cellar-text inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {selectedSlotKeys.size > 0 && (
              <button
                type="button"
                onClick={onClearSelection}
                className="hidden sm:inline-flex items-center min-h-[38px] px-3 rounded-full text-xs text-cellar-muted hover:text-cellar-text cursor-pointer"
              >
                Effacer
              </button>
            )}
            <button
              type="button"
              disabled={selectedSlotKeys.size === 0}
              onClick={onStartMultiMove}
              data-testid="multi-select-move-btn"
              className="flex-1 sm:flex-initial justify-center min-h-[40px] sm:min-h-[38px] px-4 rounded-full border border-cellar-gold/60 bg-cellar-gold/12 hover:bg-cellar-gold/20 text-xs font-medium text-cellar-gold inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap cursor-pointer"
            >
              <ArrowRightLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Déplacer{selectedSlotKeys.size > 0 ? ` (${selectedSlotKeys.size})` : ''}</span>
            </button>
            <button
              type="button"
              disabled={selectedSlotKeys.size === 0}
              onClick={onRequestMultiRemove}
              data-testid="multi-select-delete-btn"
              className="flex-1 sm:flex-initial justify-center min-h-[40px] sm:min-h-[38px] px-4 rounded-full bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover text-xs font-medium text-[#fffaf5] inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Supprimer{selectedSlotKeys.size > 0 ? ` (${selectedSlotKeys.size})` : ''}</span>
            </button>
            <button
              type="button"
              onClick={onToggleSelectionMode}
              aria-label="Quitter la sélection"
              className="hidden sm:inline-flex min-h-[38px] min-w-[38px] rounded-full hover:bg-cellar-elevated text-cellar-muted hover:text-cellar-text items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {movingSlot && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-amber-50/90 dark:bg-[#1b1f27] border border-amber-300/80 dark:border-[#dfb976]/45 text-sm"
        >
          <div className="flex items-center gap-2.5 text-cellar-text">
            <ArrowRightLeft className="w-4 h-4 text-cellar-gold shrink-0" aria-hidden="true" />
            <span>
              Déplacement : <strong>{movingSlot.nomDuVin}</strong> — sélectionnez une case vide.
            </span>
          </div>
          <button
            type="button"
            onClick={onCancelMove}
            className="min-h-[36px] px-3 text-xs font-medium text-cellar-gold hover:text-cellar-text inline-flex items-center gap-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Annuler</span>
          </button>
        </div>
      )}

      {placingItem && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-amber-50/90 dark:bg-[#1b1f27] border border-amber-300/80 dark:border-[#dfb976]/45 text-sm"
        >
          <div className="flex items-center gap-2.5 text-cellar-text">
            <Package className="w-4 h-4 text-cellar-gold shrink-0" aria-hidden="true" />
            <span>
              Placement : <strong>{placingItem.nomDuVin}</strong>
              {placingItem.millesime ? ` (${placingItem.millesime})` : ''} — touchez une case vide.
            </span>
          </div>
          <button
            type="button"
            onClick={onCancelPlaceUnplaced}
            className="min-h-[36px] px-3 text-xs font-medium text-cellar-gold hover:text-cellar-text inline-flex items-center gap-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Annuler</span>
          </button>
        </div>
      )}

      {highlightedWine && !movingSlot && !placingItem && (
        <div
          role="status"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl bg-amber-50/90 dark:bg-[#1b1f27] border border-amber-300/80 dark:border-[#dfb976]/50 text-sm"
        >
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-cellar-text min-w-0">
            <MapPin className="w-4 h-4 text-cellar-gold shrink-0" aria-hidden="true" />
            <span>
              <strong>{highlightedWine.nom}</strong>
              {highlightedWine.millesime ? ` ${highlightedWine.millesime}` : ''}
            </span>
            {highlightedSlotsAll.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {highlightedZonesSummary.map((group) => {
                  const isActiveGroup = activeZone?.nom === group.zoneName;
                  const coords = group.slots.map((s) => `L${s.ligne}C${s.colonne}`).join(', ');
                  return (
                    <button
                      key={group.zoneName}
                      type="button"
                      onClick={() => onSelectZone(group.zoneName)}
                      className={`min-h-[32px] px-2.5 py-0.5 rounded-full text-[11px] font-mono tabular-nums border transition-colors cursor-pointer ${
                        isActiveGroup
                          ? 'bg-cellar-gold/15 border-cellar-gold text-cellar-text font-medium'
                          : 'bg-cellar-surface border-cellar-border text-cellar-gold hover:border-cellar-gold/60'
                      }`}
                    >
                      {group.zoneName} · {coords}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClearHighlight}
            className="min-h-[36px] px-3 text-xs text-cellar-muted hover:text-cellar-text inline-flex items-center gap-1 shrink-0 self-end sm:self-center cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Tout afficher</span>
          </button>
        </div>
      )}

      {/* Unplaced bottles collapsible tray */}
      {showUnplacedTray && unplaced.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 p-4 rounded-2xl bg-cellar-surface border border-cellar-border">
          {unplaced.map((item) => {
            const w = winesById.get(item.idVin);
            const tok = WINE_COLOR_TOKENS[w?.couleur ?? 'Rouge'];
            const selected = placingUnplacedId === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onStartPlaceUnplaced(item.id)}
                className={`text-left p-3 rounded-xl border transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                  selected
                    ? 'bg-amber-50 dark:bg-[#232833] border-cellar-gold'
                    : 'bg-cellar-bg border-cellar-border-soft hover:border-cellar-gold/60'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm text-cellar-text font-medium truncate">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${tok.swatchBg}`} aria-hidden="true" />
                    {item.nomDuVin}
                  </div>
                  <div className="text-[11px] text-cellar-muted mt-0.5 tabular-nums truncate">
                    {item.millesime ?? 'NM'} · {w?.appellation || w?.region || 'Cave'}
                  </div>
                </div>
                <span className="text-[11px] text-cellar-gold shrink-0 font-medium">
                  {selected ? 'Active' : 'Placer'}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Main cellar view */}
      {activeZone ? (
        viewMode === 'rack' ? (
          /* ===== MODE RACK À BOUTEILLES COMPACT ===== */
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,max-content)_minmax(320px,380px)] lg:justify-center gap-6 lg:gap-8 items-start">
            <div className="space-y-3.5 min-w-0">
              {/* Proposition #3 — Memoized 3D smoked-oak cellar showcase (hovering never re-renders cubbies) */}
              <CaveRackGrid
                activeZone={activeZone}
                zoneSlotsMap={zoneSlotsMap}
                winesById={winesById}
                highlightedWineId={highlightedWineId}
                firstHighlightedSlot={highlightedSlotsInActiveZone[0] ?? null}
                isSpotlightActive={isSpotlightActive}
                isRelocatingMode={isRelocatingMode}
                movingSlot={movingSlot}
                selectionMode={selectionMode}
                selectedSlotKeys={selectedSlotKeys}
                movingMultiKeys={movingMultiKeys}
                multiMoveTargetKeys={multiMoveTargetKeys}
                firstHighlightedRef={firstHighlightedRef}
                onClickOccupiedSlot={onClickOccupiedSlot}
                onLongPressOccupiedSlot={onLongPressOccupiedSlot}
                onClickEmptySlot={onClickEmptySlot}
                onHoverSlot={setHoveredSlot}
              />

              {/* Compact legend directly under the anodized rack */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-cellar-muted px-1">
                {WINE_COLORS.map((c) => {
                  const tok = WINE_COLOR_TOKENS[c];
                  return (
                    <span key={c} className="inline-flex items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: tok.barFill }}
                      />
                      <span>{c}</span>
                    </span>
                  );
                })}
                <span className="inline-flex items-center gap-1.5 sm:pl-2.5 sm:border-l sm:border-cellar-border">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#c9a86c]" aria-hidden="true" />
                  <span>Apogée</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#e3963e]" aria-hidden="true" />
                  <span>À boire</span>
                </span>
                <span className="inline-flex items-center gap-1.5 text-[#a32037] dark:text-[#f094a3]">
                  <span className="w-3 h-3 rounded-full bg-[#c93b52] text-white text-[8px] font-bold inline-flex items-center justify-center" aria-hidden="true">!</span>
                  <span>Passé</span>
                </span>
                <span className="inline-flex items-center gap-1 text-cellar-gold">
                  <span className="px-1 rounded bg-[#14171d] border border-[#dfb976]/60 text-[#dfb976] font-mono text-[9px]" aria-hidden="true">M</span>
                  <span>Magnum</span>
                </span>
              </div>
            </div>

            {/* Right-hand editorial bottle preview card with studio photo */}
            <aside className="rounded-2xl border border-cellar-border bg-cellar-surface p-5 space-y-4 lg:sticky lg:top-24 shadow-sm dark:shadow-none">
              {previewWine && previewSlot ? (
                <>
                  {isShowingUrgentDefault && (
                    <div
                      className={`flex items-center gap-1.5 text-[11px] font-medium ${
                        previewMaturity === 'past'
                          ? 'text-[#a32037] dark:text-[#f094a3]'
                          : 'text-[#9a5b13] dark:text-[#f0b260]'
                      }`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {previewMaturity === 'past'
                          ? 'Priorité : passé son apogée'
                          : 'À ouvrir cette année'}
                      </span>
                    </div>
                  )}

                  <div className="flex items-start gap-4">
                    <WineBottleThumb wine={previewWine} size="md" className="shadow-md" />
                    <div className="min-w-0 flex-1 pt-0.5 space-y-1">
                      <div className="flex items-center gap-2 text-[11px] font-medium">
                        <span className={WINE_COLOR_TOKENS[previewWine.couleur].textAccent}>
                          {previewWine.couleur}
                        </span>
                        {previewWine.millesime && (
                          <span className="font-mono tabular-nums text-cellar-gold">
                            {previewWine.millesime}
                          </span>
                        )}
                        {previewFormatBadge && (
                          <span className="text-cellar-gold">· {previewFormatBadge.label}</span>
                        )}
                      </div>
                      <h2 className="font-serif text-[22px] font-medium text-cellar-text leading-tight">
                        {previewWine.nom}
                      </h2>
                      {previewWine.producteur && (
                        <p className="text-xs text-cellar-gold truncate">{previewWine.producteur}</p>
                      )}
                      <p className="text-[11px] font-mono tabular-nums text-cellar-muted">
                        {previewSlot.zoneName} · L{previewSlot.ligne} C{previewSlot.colonne}
                      </p>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-cellar-border-soft space-y-2 text-xs">
                    <div className="flex justify-between gap-2">
                      <span className="text-cellar-muted">Appellation</span>
                      <span className="text-cellar-text text-right truncate">
                        {[previewWine.appellation, previewWine.region].filter(Boolean).join(' · ') || '—'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-cellar-muted">Cépages</span>
                      <span className="text-cellar-text text-right truncate">
                        {previewWine.cepages || '—'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-cellar-muted">Apogée</span>
                      <span
                        className={`font-mono tabular-nums font-medium ${
                          previewMaturity === 'past'
                            ? 'text-[#a32037] dark:text-[#f094a3]'
                            : previewMaturity === 'to_drink'
                              ? 'text-[#9a5b13] dark:text-[#f0b260]'
                              : 'text-cellar-gold'
                        }`}
                      >
                        {previewWine.apogee || '—'}
                      </span>
                    </div>
                    {previewWine.tempService && (
                      <div className="flex justify-between gap-2">
                        <span className="text-cellar-muted inline-flex items-center gap-1">
                          <Thermometer className="w-3 h-3 text-cellar-gold" aria-hidden="true" />
                          Service
                        </span>
                        <span className="text-cellar-text">{previewWine.tempService}</span>
                      </div>
                    )}
                    {previewWine.commentaires && (
                      <p className="text-cellar-secondary leading-relaxed pt-1.5 border-t border-cellar-border-soft line-clamp-3">
                        {previewWine.commentaires}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onClickOccupiedSlot(previewSlot)}
                    className="w-full min-h-[42px] rounded-full bg-cellar-elevated hover:bg-cellar-hover border border-cellar-border text-xs font-medium text-cellar-text transition-colors cursor-pointer"
                  >
                    Ouvrir la fiche complète
                  </button>
                </>
              ) : (
                <div className="py-8 text-center space-y-1.5">
                  <p className="font-serif text-xl text-cellar-text">Emplacement libre</p>
                  <p className="text-xs text-cellar-muted">
                    Survolez une capsule du casier pour voir sa photo et ses notes, ou touchez un casier vide pour ajouter une bouteille.
                  </p>
                </div>
              )}
            </aside>
          </div>
        ) : (
          /* ===== MODE GRILLE (VUE DÉTAILLÉE TEXTE) ===== */
          <div className="space-y-4">
            <div className="rounded-2xl border border-cellar-border bg-cellar-surface p-4 md:p-5 overflow-x-auto shadow-sm dark:shadow-none">
              <div
                className="grid gap-2 w-full"
                style={{
                  gridTemplateColumns: `28px repeat(${activeZone.colonnes}, minmax(108px, 1fr))`,
                  minWidth: `${28 + activeZone.colonnes * 116}px`,
                }}
                data-testid="cellar-grid"
              >
                <div />
                {Array.from({ length: activeZone.colonnes }, (_, ci) => (
                  <div
                    key={`ch-${ci + 1}`}
                    className="text-center text-[10px] font-mono tabular-nums text-cellar-muted pb-1"
                  >
                    C{ci + 1}
                  </div>
                ))}

                {Array.from({ length: activeZone.lignes }, (_, ri) => {
                  const ligne = ri + 1;
                  return (
                    <div key={`row-${ligne}`} className="contents">
                      <div className="flex items-center justify-center text-[10px] font-mono tabular-nums text-cellar-muted">
                        L{ligne}
                      </div>
                      {Array.from({ length: activeZone.colonnes }, (_, ci) => {
                        const colonne = ci + 1;
                        const slot = zoneSlotsMap.get(`${ligne}:${colonne}`);
                        const wine = slot ? winesById.get(slot.idVin) : undefined;

                        if (slot && wine) {
                          const tok = WINE_COLOR_TOKENS[wine.couleur];
                          const maturity = getMaturityStatus(wine.apogee);
                          const fmtBadge = getBottleFormatBadge(wine.formatBouteille);
                          const slotKey = multiSlotKey(slot);
                          const isMultiSelected = selectedSlotKeys.has(slotKey);
                          const isMultiMoving = movingMultiKeys.has(slotKey);
                          const isHighlighted = !selectionMode && !isMultiMoving && highlightedWineId === wine.idVin;
                          const isFirstHighlighted =
                            isHighlighted &&
                            highlightedSlotsInActiveZone[0]?.ligne === slot.ligne &&
                            highlightedSlotsInActiveZone[0]?.colonne === slot.colonne;
                          const isDimmed = isSpotlightActive && !isHighlighted;
                          const isBeingMoved =
                            isMultiMoving ||
                            (movingSlot?.zoneName === slot.zoneName &&
                              movingSlot.ligne === slot.ligne &&
                              movingSlot.colonne === slot.colonne);

                          return (
                            <button
                              ref={isFirstHighlighted ? firstHighlightedRef : undefined}
                              key={`${ligne}:${colonne}`}
                              type="button"
                              onPointerDown={(e) => gridLongPress.onPointerDown(e, slot)}
                              onPointerMove={gridLongPress.onPointerMove}
                              onPointerUp={gridLongPress.onPointerUp}
                              onPointerCancel={gridLongPress.onPointerCancel}
                              onPointerLeave={gridLongPress.onPointerLeave}
                              onContextMenu={gridLongPress.onContextMenu}
                              onClick={() => {
                                if (gridLongPress.consumeTriggeredClick()) return;
                                onClickOccupiedSlot(slot);
                              }}
                              aria-pressed={selectionMode ? isMultiSelected : undefined}
                              aria-label={`${wine.nom} ${wine.millesime ?? ''}${
                                fmtBadge ? ` (${fmtBadge.label})` : ''
                              } (${wine.couleur}), ${activeZone.nom} L${ligne} C${colonne}${
                                isMultiSelected ? ', sélectionné' : ''
                              }${
                                maturity !== 'unknown' ? `, ${MATURITY_LABELS[maturity]}` : ''
                              }`}
                              data-testid={`grid-bottle-${ligne}-${colonne}`}
                              className={`group relative h-[76px] p-2.5 rounded-xl border text-left flex flex-col justify-between transition-all cursor-pointer select-none [-webkit-touch-callout:none] ${
                                tok.slotBg
                              } ${
                                isMultiSelected && !isMultiMoving
                                  ? 'border-cellar-gold ring-2 ring-cellar-gold z-20'
                                  : maturity === 'past'
                                    ? 'border-[#c93b52]'
                                    : tok.slotBorder
                              } ${
                                isHighlighted
                                  ? 'slot-highlighted border-cellar-gold ring-2 ring-cellar-gold z-20'
                                  : ''
                              } ${isDimmed ? 'opacity-25 saturate-50' : ''} ${
                                isBeingMoved ? 'opacity-40 ring-2 ring-cellar-gold' : ''
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1 text-[10px]">
                                <span className={`font-mono font-semibold ${tok.textAccent}`}>
                                  {tok.code}
                                  {fmtBadge ? `·${fmtBadge.short}` : ''}
                                </span>
                                <div className="flex items-center gap-1">
                                  {isMultiSelected && !isMultiMoving ? (
                                    <span
                                      aria-hidden="true"
                                      className="w-4 h-4 rounded-full bg-cellar-gold text-[#14110e] inline-flex items-center justify-center"
                                    >
                                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                                    </span>
                                  ) : (
                                    <>
                                      {maturity === 'past' && (
                                        <span title="Passé son apogée" aria-label="Passé son apogée" className="text-[#a32037] dark:text-[#ff9aaa] font-bold leading-none">
                                          !
                                        </span>
                                      )}
                                      {maturity === 'to_drink' && (
                                        <span title="À boire" aria-label="À boire" className="text-[#9a5b13] dark:text-[#f0b260] leading-none">
                                          ◆
                                        </span>
                                      )}
                                      {maturity === 'peak' && (
                                        <span title="À point / Apogée" aria-label="À point / Apogée" className="text-cellar-gold leading-none">
                                          ◇
                                        </span>
                                      )}
                                      <span className="font-mono tabular-nums text-cellar-text font-medium">
                                        {wine.millesime ?? 'NM'}
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>
                              <div className="text-[11px] font-medium leading-tight text-cellar-text line-clamp-2">
                                {wine.nom}
                              </div>
                            </button>
                          );
                        }

                        const emptyKey = multiSlotKey({ zoneName: activeZone.nom, ligne, colonne });
                        const isManualTarget = multiMoveTargetKeys.has(emptyKey);

                        return (
                          <button
                            key={`${ligne}:${colonne}`}
                            type="button"
                            onClick={() => onClickEmptySlot(activeZone.nom, ligne, colonne)}
                            aria-pressed={isManualTarget || undefined}
                            aria-label={`Emplacement vide ${activeZone.nom} L${ligne} C${colonne}${
                              isManualTarget
                                ? ' — sélectionné comme destination'
                                : isRelocatingMode
                                  ? ' — déposer ici'
                                  : ' — ajouter un vin'
                            }`}
                            className={`group h-[76px] rounded-xl border flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                              isManualTarget
                                ? 'border-cellar-gold bg-cellar-gold/20 text-cellar-gold ring-1 ring-cellar-gold'
                                : isRelocatingMode
                                  ? 'border-dashed border-cellar-gold bg-amber-50/70 dark:bg-[#211b14]/60 text-cellar-gold'
                                  : 'border-dashed border-cellar-border bg-cellar-bg/50 hover:bg-cellar-elevated hover:border-cellar-gold/55 text-cellar-muted hover:text-cellar-gold'
                            }`}
                          >
                            {isManualTarget ? (
                              <span className="w-6 h-6 rounded-full bg-cellar-gold text-[#14110e] inline-flex items-center justify-center">
                                <Check className="w-3.5 h-3.5 stroke-[3]" aria-hidden="true" />
                              </span>
                            ) : (
                              <Plus
                                className={`w-4 h-4 transition-opacity ${
                                  selectionMode && !isRelocatingMode
                                    ? 'opacity-0'
                                    : 'opacity-50 group-hover:opacity-100'
                                }`}
                                aria-hidden="true"
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-cellar-muted px-1">
              {WINE_COLORS.map((c) => {
                const tok = WINE_COLOR_TOKENS[c];
                return (
                  <span key={c} className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: tok.barFill }} aria-hidden="true" />
                    <span>{c}</span>
                  </span>
                );
              })}
              <span className="inline-flex items-center gap-1.5 pl-3 border-l border-cellar-border">
                <span className="text-cellar-gold" aria-hidden="true">◇</span>
                <span>Apogée</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="text-[#9a5b13] dark:text-[#f0b260]" aria-hidden="true">◆</span>
                <span>À boire</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#a32037] dark:text-[#f094a3]">
                <span className="font-bold" aria-hidden="true">!</span>
                <span>Passé</span>
              </span>
            </div>
          </div>
        )
      ) : (
        <div className="rounded-2xl border border-cellar-border bg-cellar-surface p-14 text-center space-y-3">
          <p className="font-serif text-2xl text-cellar-text">Aucun casier configuré</p>
          <p className="text-sm text-cellar-secondary max-w-md mx-auto">
            Ajoutez un premier casier ou importez votre fichier Caves.csv depuis l’onglet Outils.
          </p>
          <button
            type="button"
            onClick={onOpenNewZone}
            className="mt-2 min-h-[44px] px-5 rounded-full bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover text-sm font-medium text-[#fffaf5] cursor-pointer"
          >
            Créer un casier
          </button>
        </div>
      )}
    </div>
  );
});
