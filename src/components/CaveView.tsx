import { useState, useMemo, useEffect, useRef } from 'react';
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
} from 'lucide-react';
import type { CellarSlot, CellarZone, UnplacedBottle, Wine } from '../types/cellar';
import { getMaturityStatus, MATURITY_LABELS } from '../utils/plocParser';
import { WINE_COLORS, WINE_COLOR_TOKENS } from '../utils/wineTheme';
import {
  formatShortVintage,
  getBottleFormatBadge,
  RACK_CAPSULE_STYLES,
} from '../utils/winePhoto';
import { WineBottleThumb } from './WineBottleThumb';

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
  onChangeViewMode: (mode: CaveViewMode) => void;
  onSelectZone: (zoneName: string) => void;
  onOpenNewZone: () => void;
  onOpenEditZone: (zone: CellarZone) => void;
  onClickOccupiedSlot: (slot: CellarSlot) => void;
  onClickEmptySlot: (zoneName: string, ligne: number, colonne: number) => void;
  onCancelMove: () => void;
  onStartPlaceUnplaced: (unplacedId: string) => void;
  onCancelPlaceUnplaced: () => void;
  onClearHighlight: () => void;
}

const MATURITY_PREVIEW_PRIORITY: Record<string, number> = {
  past: 0,
  to_drink: 1,
  peak: 2,
  wait: 3,
  unknown: 4,
};

export function CaveView({
  zones,
  slots,
  winesById,
  unplaced,
  activeZoneName,
  viewMode,
  highlightedWineId,
  movingSlot,
  placingUnplacedId,
  onChangeViewMode,
  onSelectZone,
  onOpenNewZone,
  onOpenEditZone,
  onClickOccupiedSlot,
  onClickEmptySlot,
  onCancelMove,
  onStartPlaceUnplaced,
  onCancelPlaceUnplaced,
  onClearHighlight,
}: CaveViewProps) {
  const [showUnplacedTray, setShowUnplacedTray] = useState(false);
  const [hoveredSlot, setHoveredSlot] = useState<CellarSlot | null>(null);
  const firstHighlightedRef = useRef<HTMLButtonElement | null>(null);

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
  const isRelocatingMode = Boolean(movingSlot || placingItem);
  const isSpotlightActive = Boolean(highlightedWine && !isRelocatingMode);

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
          <h1 className="font-serif text-3xl md:text-[40px] font-medium text-[#f4efe8] tracking-tight leading-none">
            {activeZone ? activeZone.nom : 'Plan de cave'}
          </h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[#a89c8f] tabular-nums">
            {activeZone ? (
              <>
                <span className="font-mono text-xs text-[#c9a86c]">
                  {zoneStats.occupied} / {zoneStats.capacity}
                </span>
                <span aria-hidden="true" className="hidden sm:inline text-[#4a4139]">·</span>
                <span className="text-xs sm:text-sm">
                  {activeZone.description || `${activeZone.lignes} × ${activeZone.colonnes} emplacements`}
                </span>
              </>
            ) : (
              <span>Créez un casier ou importez vos données depuis Outils.</span>
            )}
            {unplaced.length > 0 && (
              <>
                <span aria-hidden="true" className="hidden sm:inline text-[#4a4139]">·</span>
                <button
                  type="button"
                  onClick={() => setShowUnplacedTray((v) => !v)}
                  aria-expanded={showUnplacedTray}
                  className="min-h-[36px] inline-flex items-center gap-1.5 text-xs text-[#e3c994] hover:text-[#f4efe8] transition-colors cursor-pointer"
                >
                  <Package className="w-3.5 h-3.5 text-[#c9a86c]" aria-hidden="true" />
                  <span>{unplaced.length} à placer</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Right minimalist controls: zone switch + Rack/Grille toggle + manage */}
        <div className="flex flex-wrap items-center gap-2.5">
          {zones.length > 1 && (
            <div className="flex items-center gap-1 p-1 rounded-full bg-white/[0.03] border border-white/[0.06] overflow-x-auto max-w-full">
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
                        ? 'bg-[#26201a] text-[#f4efe8] shadow-sm'
                        : 'text-[#9a8d80] hover:text-[#e6dfd5]'
                    }`}
                  >
                    {z.nom} <span className="text-[#9a8d80] font-mono ml-1">{count}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Rack (default) | Grille segmented toggle */}
          <div
            role="group"
            aria-label="Mode d’affichage de la cave"
            className="flex items-center gap-1 p-1 rounded-full bg-white/[0.03] border border-white/[0.06]"
          >
            <button
              type="button"
              onClick={() => onChangeViewMode('rack')}
              aria-pressed={viewMode === 'rack'}
              className={`min-h-[38px] px-3.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === 'rack'
                  ? 'bg-[#26201a] text-[#e3c994] shadow-sm'
                  : 'text-[#9a8d80] hover:text-[#e6dfd5]'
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
                  ? 'bg-[#26201a] text-[#e3c994] shadow-sm'
                  : 'text-[#9a8d80] hover:text-[#e6dfd5]'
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
                onClick={() => onOpenEditZone(activeZone)}
                aria-label={`Modifier le casier ${activeZone.nom}`}
                className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-full border border-white/[0.07] bg-white/[0.02] hover:bg-white/[0.06] text-[#a89c8f] hover:text-[#f4efe8] transition-colors cursor-pointer"
              >
                <Settings2 className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={onOpenNewZone}
              aria-label="Ajouter un nouveau casier"
              className="min-h-[42px] px-3.5 flex items-center gap-1.5 rounded-full border border-white/[0.07] bg-white/[0.02] hover:bg-white/[0.06] text-xs text-[#e6dfd5] whitespace-nowrap transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-[#c9a86c]" aria-hidden="true" />
              <span>Casier</span>
            </button>
          </div>
        </div>
      </div>

      {/* Contextual banners (move / place / locate) */}
      {movingSlot && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#1f1912] border border-[#c9a86c]/40 text-sm"
        >
          <div className="flex items-center gap-2.5 text-[#f4efe8]">
            <ArrowRightLeft className="w-4 h-4 text-[#c9a86c] shrink-0" aria-hidden="true" />
            <span>
              Déplacement : <strong>{movingSlot.nomDuVin}</strong> — sélectionnez une case vide.
            </span>
          </div>
          <button
            type="button"
            onClick={onCancelMove}
            className="min-h-[36px] px-3 text-xs text-[#e3c994] hover:text-[#f4efe8] inline-flex items-center gap-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Annuler</span>
          </button>
        </div>
      )}

      {placingItem && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#1f1912] border border-[#c9a86c]/40 text-sm"
        >
          <div className="flex items-center gap-2.5 text-[#f4efe8]">
            <Package className="w-4 h-4 text-[#c9a86c] shrink-0" aria-hidden="true" />
            <span>
              Placement : <strong>{placingItem.nomDuVin}</strong>
              {placingItem.millesime ? ` (${placingItem.millesime})` : ''} — touchez une case vide.
            </span>
          </div>
          <button
            type="button"
            onClick={onCancelPlaceUnplaced}
            className="min-h-[36px] px-3 text-xs text-[#e3c994] hover:text-[#f4efe8] inline-flex items-center gap-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Annuler</span>
          </button>
        </div>
      )}

      {highlightedWine && !movingSlot && !placingItem && (
        <div
          role="status"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#1c1712] border border-[#c9a86c]/45 text-sm"
        >
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[#f4efe8] min-w-0">
            <MapPin className="w-4 h-4 text-[#c9a86c] shrink-0" aria-hidden="true" />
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
                          ? 'bg-[#c9a86c]/20 border-[#c9a86c]/60 text-[#f4efe8]'
                          : 'bg-white/[0.04] border-white/[0.1] text-[#d9bd86] hover:border-[#c9a86c]/45'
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
            className="min-h-[36px] px-3 text-xs text-[#a89c8f] hover:text-[#f4efe8] inline-flex items-center gap-1 shrink-0 self-end sm:self-center cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Tout afficher</span>
          </button>
        </div>
      )}

      {/* Unplaced bottles collapsible tray */}
      {showUnplacedTray && unplaced.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 p-4 rounded-2xl bg-[#13110f] border border-white/[0.06]">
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
                    ? 'bg-[#261f16] border-[#c9a86c]/70'
                    : 'bg-[#0f0d0c] border-white/[0.06] hover:border-white/[0.16]'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm text-[#f4efe8] font-medium truncate">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${tok.swatchBg}`} aria-hidden="true" />
                    {item.nomDuVin}
                  </div>
                  <div className="text-[11px] text-[#9a8d80] mt-0.5 tabular-nums truncate">
                    {item.millesime ?? 'NM'} · {w?.appellation || w?.region || 'Cave'}
                  </div>
                </div>
                <span className="text-[11px] text-[#c9a86c] shrink-0 font-medium">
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
              <div className="rack-cabinet rounded-2xl border border-white/[0.07] p-3 sm:px-6 sm:py-5 overflow-x-auto">
                <div
                  className="grid gap-1.5 sm:gap-2 mx-auto w-fit max-w-full"
                  style={{
                    gridTemplateColumns: `22px repeat(${activeZone.colonnes}, minmax(48px, 58px))`,
                  }}
                  data-testid="cellar-rack"
                >
                  {/* Column index header */}
                  <div />
                  {Array.from({ length: activeZone.colonnes }, (_, ci) => (
                    <div
                      key={`rc-${ci + 1}`}
                      className="text-center text-[10px] font-mono tabular-nums text-[#9a8d80] pb-0.5"
                    >
                      C{ci + 1}
                    </div>
                  ))}

                  {/* Compact rack rows & cubbies */}
                  {Array.from({ length: activeZone.lignes }, (_, ri) => {
                    const ligne = ri + 1;
                    return (
                      <div key={`rrow-${ligne}`} className="contents">
                        <div className="flex items-center justify-center text-[10px] font-mono tabular-nums text-[#9a8d80]">
                          L{ligne}
                        </div>
                        {Array.from({ length: activeZone.colonnes }, (_, ci) => {
                          const colonne = ci + 1;
                          const slot = zoneSlotsMap.get(`${ligne}:${colonne}`);
                          const wine = slot ? winesById.get(slot.idVin) : undefined;

                          if (slot && wine) {
                            const cap = RACK_CAPSULE_STYLES[wine.couleur];
                            const maturity = getMaturityStatus(wine.apogee);
                            const fmtBadge = getBottleFormatBadge(wine.formatBouteille);
                            const isHighlighted = highlightedWineId === wine.idVin;
                            const isFirstHighlighted =
                              isHighlighted &&
                              highlightedSlotsInActiveZone[0]?.ligne === slot.ligne &&
                              highlightedSlotsInActiveZone[0]?.colonne === slot.colonne;
                            const isDimmed = isSpotlightActive && !isHighlighted;
                            const isBeingMoved =
                              movingSlot?.zoneName === slot.zoneName &&
                              movingSlot.ligne === slot.ligne &&
                              movingSlot.colonne === slot.colonne;

                            return (
                              <div
                                key={`${ligne}:${colonne}`}
                                className="rack-cubby rounded-lg h-[48px] sm:h-[56px] flex items-center justify-center relative"
                              >
                                <button
                                  ref={isFirstHighlighted ? firstHighlightedRef : undefined}
                                  type="button"
                                  onClick={() => onClickOccupiedSlot(slot)}
                                  onMouseEnter={() => setHoveredSlot(slot)}
                                  onFocus={() => setHoveredSlot(slot)}
                                  aria-label={`${wine.nom} ${wine.millesime ?? ''}${
                                    fmtBadge ? ` (${fmtBadge.label})` : ''
                                  } (${wine.couleur}), ${activeZone.nom} L${ligne} C${colonne}${
                                    maturity !== 'unknown' ? `, ${MATURITY_LABELS[maturity]}` : ''
                                  }`}
                                  className={`bottle-end relative w-[40px] h-[40px] sm:w-[44px] sm:h-[44px] rounded-full flex items-center justify-center cursor-pointer transition-all duration-200 ${
                                    isHighlighted ? 'slot-highlighted scale-110 ring-2 ring-[#e3c994] z-20' : ''
                                  } ${isDimmed ? 'opacity-25 scale-[0.9] saturate-50' : ''} ${
                                    isBeingMoved ? 'opacity-40 scale-95' : ''
                                  }`}
                                  style={{
                                    background: cap.outerRing,
                                    ...(isHighlighted
                                      ? {}
                                      : {
                                          boxShadow:
                                            maturity === 'past'
                                              ? '0 0 0 1.5px rgba(224, 98, 118, 0.9), 0 4px 10px rgba(0,0,0,0.75)'
                                              : maturity === 'to_drink'
                                                ? '0 0 0 1.5px rgba(240, 178, 96, 0.8), 0 4px 10px rgba(0,0,0,0.75)'
                                                : maturity === 'peak'
                                                  ? '0 0 0 1.5px rgba(201, 168, 108, 0.55), 0 4px 10px rgba(0,0,0,0.75)'
                                                  : '0 0 0 1px rgba(255,255,255,0.08), 0 4px 10px rgba(0,0,0,0.75)',
                                        }),
                                  }}
                                >
                                  <span
                                    className={`w-[74%] h-[74%] rounded-full flex items-center justify-center relative overflow-hidden ${cap.textColor}`}
                                    style={{
                                      background: cap.innerCap,
                                      boxShadow: `inset 0 1.5px 3px ${cap.highlightColor}, inset 0 -2px 4px rgba(0,0,0,0.5)`,
                                    }}
                                  >
                                    <span className="font-mono text-[10px] sm:text-[11px] font-medium tabular-nums tracking-tight leading-none">
                                      {formatShortVintage(wine.millesime)}
                                    </span>
                                  </span>

                                  {maturity === 'past' ? (
                                    <span
                                      aria-hidden="true"
                                      title="Passé son apogée"
                                      className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-[#c93b52] border border-[#0e0b09] text-[#fff] text-[9px] font-bold flex items-center justify-center leading-none"
                                    >
                                      !
                                    </span>
                                  ) : (maturity === 'to_drink' || maturity === 'peak') && (
                                    <span
                                      aria-hidden="true"
                                      className={`absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border border-[#0e0b09] ${
                                        maturity === 'to_drink' ? 'bg-[#f0b260]' : 'bg-[#c9a86c]'
                                      }`}
                                    />
                                  )}

                                  {fmtBadge && (
                                    <span
                                      aria-hidden="true"
                                      title={fmtBadge.label}
                                      className="absolute -bottom-1 -left-1 min-w-[14px] h-[14px] px-0.5 rounded bg-[#14110e] border border-[#c9a86c]/70 text-[#f4efe8] font-mono text-[8px] font-semibold flex items-center justify-center leading-none"
                                    >
                                      {fmtBadge.short}
                                    </span>
                                  )}
                                </button>
                              </div>
                            );
                          }

                          return (
                            <button
                              key={`${ligne}:${colonne}`}
                              type="button"
                              onClick={() => onClickEmptySlot(activeZone.nom, ligne, colonne)}
                              aria-label={`Emplacement vide ${activeZone.nom} L${ligne} C${colonne}${
                                isRelocatingMode ? ' — déposer ici' : ' — ajouter un vin'
                              }`}
                              className={`group h-[48px] sm:h-[56px] rounded-lg flex items-center justify-center transition-all cursor-pointer ${
                                isRelocatingMode ? 'rack-cubby-active' : 'rack-cubby hover:brightness-125'
                              }`}
                            >
                              <Plus
                                className={`w-3.5 h-3.5 transition-opacity ${
                                  isRelocatingMode
                                    ? 'text-[#c9a86c] opacity-80'
                                    : 'text-[#8e8276] opacity-0 group-hover:opacity-90'
                                }`}
                                aria-hidden="true"
                              />
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Compact legend directly under the oak rack */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-[#9a8d80] px-1">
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
                <span className="inline-flex items-center gap-1.5 sm:pl-2.5 sm:border-l sm:border-white/[0.08]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#c9a86c]" aria-hidden="true" />
                  <span>Apogée</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#f0b260]" aria-hidden="true" />
                  <span>À boire</span>
                </span>
                <span className="inline-flex items-center gap-1.5 text-[#f094a3]">
                  <span className="w-3 h-3 rounded-full bg-[#c93b52] text-white text-[8px] font-bold inline-flex items-center justify-center" aria-hidden="true">!</span>
                  <span>Passé</span>
                </span>
                <span className="inline-flex items-center gap-1 text-[#d9bd86]">
                  <span className="px-1 rounded bg-[#14110e] border border-[#c9a86c]/60 font-mono text-[9px]" aria-hidden="true">M</span>
                  <span>Magnum</span>
                </span>
              </div>
            </div>

            {/* Right-hand editorial bottle preview card with studio photo */}
            <aside className="rounded-2xl border border-white/[0.06] bg-[#12100e] p-5 space-y-4 lg:sticky lg:top-24">
              {previewWine && previewSlot ? (
                <>
                  {isShowingUrgentDefault && (
                    <div
                      className={`flex items-center gap-1.5 text-[11px] font-medium ${
                        previewMaturity === 'past' ? 'text-[#f094a3]' : 'text-[#f0b260]'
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
                    <WineBottleThumb wine={previewWine} size="md" className="shadow-lg" />
                    <div className="min-w-0 flex-1 pt-0.5 space-y-1">
                      <div className="flex items-center gap-2 text-[11px]">
                        <span className={WINE_COLOR_TOKENS[previewWine.couleur].textAccent}>
                          {previewWine.couleur}
                        </span>
                        {previewWine.millesime && (
                          <span className="font-mono tabular-nums text-[#d9bd86]">
                            {previewWine.millesime}
                          </span>
                        )}
                        {previewFormatBadge && (
                          <span className="text-[#c9a86c]">· {previewFormatBadge.label}</span>
                        )}
                      </div>
                      <h2 className="font-serif text-[22px] font-medium text-[#f4efe8] leading-tight">
                        {previewWine.nom}
                      </h2>
                      {previewWine.producteur && (
                        <p className="text-xs text-[#c9a86c] truncate">{previewWine.producteur}</p>
                      )}
                      <p className="text-[11px] font-mono tabular-nums text-[#9a8d80]">
                        {previewSlot.zoneName} · L{previewSlot.ligne} C{previewSlot.colonne}
                      </p>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-white/[0.06] space-y-2 text-xs">
                    <div className="flex justify-between gap-2">
                      <span className="text-[#9a8d80]">Appellation</span>
                      <span className="text-[#e6dfd5] text-right truncate">
                        {[previewWine.appellation, previewWine.region].filter(Boolean).join(' · ') || '—'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#9a8d80]">Cépages</span>
                      <span className="text-[#e6dfd5] text-right truncate">
                        {previewWine.cepages || '—'}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-[#9a8d80]">Apogée</span>
                      <span
                        className={`font-mono tabular-nums ${
                          previewMaturity === 'past'
                            ? 'text-[#f094a3]'
                            : previewMaturity === 'to_drink'
                              ? 'text-[#f0b260]'
                              : 'text-[#e3c994]'
                        }`}
                      >
                        {previewWine.apogee || '—'}
                      </span>
                    </div>
                    {previewWine.tempService && (
                      <div className="flex justify-between gap-2">
                        <span className="text-[#9a8d80] inline-flex items-center gap-1">
                          <Thermometer className="w-3 h-3 text-[#c9a86c]" aria-hidden="true" />
                          Service
                        </span>
                        <span className="text-[#e6dfd5]">{previewWine.tempService}</span>
                      </div>
                    )}
                    {previewWine.commentaires && (
                      <p className="text-[#bdb2a5] leading-relaxed pt-1.5 border-t border-white/[0.05] line-clamp-3">
                        {previewWine.commentaires}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onClickOccupiedSlot(previewSlot)}
                    className="w-full min-h-[42px] rounded-full bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-[#f4efe8] transition-colors cursor-pointer"
                  >
                    Ouvrir la fiche complète
                  </button>
                </>
              ) : (
                <div className="py-8 text-center space-y-1.5">
                  <p className="font-serif text-xl text-[#f4efe8]">Emplacement libre</p>
                  <p className="text-xs text-[#9a8d80]">
                    Survolez une capsule du casier pour voir sa photo et ses notes, ou touchez un casier vide pour ajouter une bouteille.
                  </p>
                </div>
              )}
            </aside>
          </div>
        ) : (
          /* ===== MODE GRILLE (VUE DÉTAILLÉE TEXTE) ===== */
          <div className="space-y-4">
            <div className="rounded-2xl border border-white/[0.07] bg-[#12100e] p-4 md:p-5 overflow-x-auto">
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
                    className="text-center text-[10px] font-mono tabular-nums text-[#9a8d80] pb-1"
                  >
                    C{ci + 1}
                  </div>
                ))}

                {Array.from({ length: activeZone.lignes }, (_, ri) => {
                  const ligne = ri + 1;
                  return (
                    <div key={`row-${ligne}`} className="contents">
                      <div className="flex items-center justify-center text-[10px] font-mono tabular-nums text-[#9a8d80]">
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
                          const isHighlighted = highlightedWineId === wine.idVin;
                          const isFirstHighlighted =
                            isHighlighted &&
                            highlightedSlotsInActiveZone[0]?.ligne === slot.ligne &&
                            highlightedSlotsInActiveZone[0]?.colonne === slot.colonne;
                          const isDimmed = isSpotlightActive && !isHighlighted;
                          const isBeingMoved =
                            movingSlot?.zoneName === slot.zoneName &&
                            movingSlot.ligne === slot.ligne &&
                            movingSlot.colonne === slot.colonne;

                          return (
                            <button
                              ref={isFirstHighlighted ? firstHighlightedRef : undefined}
                              key={`${ligne}:${colonne}`}
                              type="button"
                              onClick={() => onClickOccupiedSlot(slot)}
                              aria-label={`${wine.nom} ${wine.millesime ?? ''}${
                                fmtBadge ? ` (${fmtBadge.label})` : ''
                              } (${wine.couleur}), ${activeZone.nom} L${ligne} C${colonne}${
                                maturity !== 'unknown' ? `, ${MATURITY_LABELS[maturity]}` : ''
                              }`}
                              className={`group relative h-[76px] p-2.5 rounded-xl border text-left flex flex-col justify-between transition-all cursor-pointer ${
                                tok.slotBg
                              } ${
                                maturity === 'past' ? 'border-[#d9536a]' : tok.slotBorder
                              } ${
                                isHighlighted
                                  ? 'slot-highlighted border-[#e3c994] ring-2 ring-[#e3c994] z-20'
                                  : ''
                              } ${isDimmed ? 'opacity-25 saturate-50' : ''} ${
                                isBeingMoved ? 'opacity-45 ring-2 ring-[#c9a86c]' : ''
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1 text-[10px]">
                                <span className={`font-mono font-semibold ${tok.textAccent}`}>
                                  {tok.code}
                                  {fmtBadge ? `·${fmtBadge.short}` : ''}
                                </span>
                                <div className="flex items-center gap-1">
                                  {maturity === 'past' && (
                                    <span title="Passé son apogée" aria-label="Passé son apogée" className="text-[#ff9aaa] font-bold leading-none">
                                      !
                                    </span>
                                  )}
                                  {maturity === 'to_drink' && (
                                    <span title="À boire" aria-label="À boire" className="text-[#f0b260] leading-none">
                                      ◆
                                    </span>
                                  )}
                                  {maturity === 'peak' && (
                                    <span title="À point / Apogée" aria-label="À point / Apogée" className="text-[#e3c994] leading-none">
                                      ◇
                                    </span>
                                  )}
                                  <span className="font-mono tabular-nums text-[#f4efe8]/95">
                                    {wine.millesime ?? 'NM'}
                                  </span>
                                </div>
                              </div>
                              <div className="text-[11px] font-medium leading-tight text-[#f4efe8] line-clamp-2">
                                {wine.nom}
                              </div>
                            </button>
                          );
                        }

                        return (
                          <button
                            key={`${ligne}:${colonne}`}
                            type="button"
                            onClick={() => onClickEmptySlot(activeZone.nom, ligne, colonne)}
                            aria-label={`Emplacement vide ${activeZone.nom} L${ligne} C${colonne}${
                              isRelocatingMode ? ' — déposer ici' : ' — ajouter un vin'
                            }`}
                            className={`group h-[76px] rounded-xl border border-dashed flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                              isRelocatingMode
                                ? 'border-[#c9a86c]/60 bg-[#211b14]/60 text-[#e3c994]'
                                : 'border-white/[0.06] bg-white/[0.015] hover:bg-white/[0.04] hover:border-white/[0.16] text-[#8e8276] hover:text-[#c9a86c]'
                            }`}
                          >
                            <Plus className="w-4 h-4 opacity-40 group-hover:opacity-100 transition-opacity" aria-hidden="true" />
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#9a8d80] px-1">
              {WINE_COLORS.map((c) => {
                const tok = WINE_COLOR_TOKENS[c];
                return (
                  <span key={c} className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: tok.barFill }} aria-hidden="true" />
                    <span>{c}</span>
                  </span>
                );
              })}
              <span className="inline-flex items-center gap-1.5 pl-3 border-l border-white/[0.08]">
                <span className="text-[#e3c994]" aria-hidden="true">◇</span>
                <span>Apogée</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="text-[#f0b260]" aria-hidden="true">◆</span>
                <span>À boire</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#f094a3]">
                <span className="font-bold" aria-hidden="true">!</span>
                <span>Passé</span>
              </span>
            </div>
          </div>
        )
      ) : (
        <div className="rounded-2xl border border-white/[0.07] bg-[#13110f] p-14 text-center space-y-3">
          <p className="font-serif text-2xl text-[#f4efe8]">Aucun casier configuré</p>
          <p className="text-sm text-[#a89c8f] max-w-md mx-auto">
            Ajoutez un premier casier ou importez votre fichier Caves.csv depuis l’onglet Outils.
          </p>
          <button
            type="button"
            onClick={onOpenNewZone}
            className="mt-2 min-h-[44px] px-5 rounded-full bg-[#7c2434] hover:bg-[#932c3f] text-sm font-medium text-[#f4efe8] cursor-pointer"
          >
            Créer un casier
          </button>
        </div>
      )}
    </div>
  );
}
