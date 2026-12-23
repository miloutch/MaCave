import { useState, useEffect, useMemo } from 'react';
import {
  X,
  MapPin,
  Minus,
  Plus,
  Check,
  Wine as WineIcon,
  ArrowDown,
  Package,
  Mic,
  AlertCircle,
} from 'lucide-react';
import type { CellarSlot, CellarZone, Wine } from '../types/cellar';
import { findGroupedSlotsToConsume, type SlotCoord } from '../utils/cellarActions';
import { WINE_COLOR_TOKENS } from '../utils/wineTheme';
import { WineBottleThumb } from './WineBottleThumb';
import { RackBottleVisual } from './RackBottleVisual';

interface ConsumeConfirmModalProps {
  open: boolean;
  wine: Wine | null;
  preferredSlot?: CellarSlot | null;
  preferredZoneName?: string;
  initialCount?: number;
  voiceCommandTranscript?: string;
  zones: CellarZone[];
  slots: CellarSlot[];
  winesById: Map<string, Wine>;
  onClose: () => void;
  onConfirm: (
    wine: Wine,
    selectedSlots: SlotCoord[],
    count: number,
    tastingNote?: string,
    tastingScore?: number | null
  ) => void;
}

function coordKey(s: SlotCoord): string {
  return `${s.zoneName}::${s.ligne}::${s.colonne}`;
}

export function ConsumeConfirmModal({
  open,
  wine,
  preferredSlot,
  preferredZoneName,
  initialCount = 1,
  voiceCommandTranscript,
  zones,
  slots,
  winesById,
  onClose,
  onConfirm,
}: ConsumeConfirmModalProps) {
  const [count, setCount] = useState(1);
  const [selectedSlots, setSelectedSlots] = useState<SlotCoord[]>([]);
  const [activeZoneName, setActiveZoneName] = useState('');
  const [tastingNote, setTastingNote] = useState('');
  const [tastingScore, setTastingScore] = useState('');

  const matchingSlots = useMemo(() => {
    if (!wine) return [];
    return slots
      .filter((s) => s.idVin === wine.idVin)
      .sort((a, b) => a.zoneName.localeCompare(b.zoneName) || a.ligne - b.ligne || a.colonne - b.colonne);
  }, [slots, wine]);

  const unplacedCount = useMemo(() => {
    if (!wine) return 0;
    return Math.max(0, wine.stock - matchingSlots.length);
  }, [wine, matchingSlots.length]);

  const matchingByZone = useMemo(() => {
    const map = new Map<string, CellarSlot[]>();
    for (const s of matchingSlots) {
      const list = map.get(s.zoneName) ?? [];
      list.push(s);
      map.set(s.zoneName, list);
    }
    return map;
  }, [matchingSlots]);

  const relevantZones = useMemo(() => {
    const withWine = zones.filter((z) => matchingByZone.has(z.nom));
    return withWine.length > 0 ? withWine : zones;
  }, [zones, matchingByZone]);

  // Initialize pointed slot(s) and count on open
  useEffect(() => {
    if (!open || !wine) return;
    const targetCount = Math.max(1, Math.min(Math.max(1, wine.stock), initialCount || 1));
    setCount(targetCount);
    setTastingNote('');
    setTastingScore('');

    let anchorSlot = preferredSlot ?? null;
    if (!anchorSlot && preferredZoneName) {
      const inHintZone = matchingSlots.filter((s) => s.zoneName === preferredZoneName);
      if (inHintZone.length > 0) {
        anchorSlot = inHintZone[inHintZone.length - 1];
      }
    }

    const initialSlots = findGroupedSlotsToConsume(matchingSlots, targetCount, anchorSlot);
    setSelectedSlots(initialSlots);

    const firstZone =
      preferredSlot?.zoneName ??
      (preferredZoneName && matchingByZone.has(preferredZoneName) ? preferredZoneName : undefined) ??
      initialSlots[0]?.zoneName ??
      matchingSlots[0]?.zoneName ??
      zones[0]?.nom ??
      '';
    setActiveZoneName(firstZone);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    open,
    wine?.idVin,
    initialCount,
    preferredZoneName,
    preferredSlot?.zoneName,
    preferredSlot?.ligne,
    preferredSlot?.colonne,
  ]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const activeZone = useMemo(
    () => zones.find((z) => z.nom === activeZoneName) ?? relevantZones[0] ?? null,
    [zones, relevantZones, activeZoneName]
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

  const selectedSlotOrder = useMemo(() => {
    const map = new Map<string, number>();
    selectedSlots.forEach((s, i) => map.set(coordKey(s), i + 1));
    return map;
  }, [selectedSlots]);

  if (!open || !wine) return null;

  const colorToken = WINE_COLOR_TOKENS[wine.couleur];
  const maxStock = Math.max(1, wine.stock);
  const unplacedTaken = Math.max(0, count - selectedSlots.length);

  const handleCountDelta = (delta: number) => {
    const nextCount = Math.max(1, Math.min(maxStock, count + delta));
    setCount(nextCount);
    const anchor = selectedSlots[0]
      ? matchingSlots.find(
          (s) =>
            s.zoneName === selectedSlots[0].zoneName &&
            s.ligne === selectedSlots[0].ligne &&
            s.colonne === selectedSlots[0].colonne
        ) ?? preferredSlot
      : preferredSlot;
    const nextSelected = findGroupedSlotsToConsume(matchingSlots, nextCount, anchor);
    setSelectedSlots(nextSelected);
    if (nextSelected[0] && !matchingByZone.has(activeZoneName)) {
      setActiveZoneName(nextSelected[0].zoneName);
    }
  };

  const handleToggleWineSlot = (slot: CellarSlot) => {
    const target: SlotCoord = {
      zoneName: slot.zoneName,
      ligne: slot.ligne,
      colonne: slot.colonne,
    };
    const key = coordKey(target);
    setSelectedSlots((prev) => {
      const existingIdx = prev.findIndex((s) => coordKey(s) === key);
      if (existingIdx !== -1) {
        // Keep at least 1 slot selected if all bottles must come from racks (no unplaced available)
        if (prev.length === 1 && count <= matchingSlots.length && unplacedCount === 0) {
          return prev;
        }
        return prev.filter((_, i) => i !== existingIdx);
      }
      if (count === 1) {
        // Smooth 1-tap swap when taking 1 bottle
        return [target];
      }
      if (prev.length >= count) {
        return [...prev.slice(1), target];
      }
      return [...prev, target];
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const rawScore = tastingScore.trim().replace(',', '.');
    const parsed = rawScore ? Number(rawScore) : NaN;
    const score = Number.isFinite(parsed) ? Math.max(0, Math.min(20, Math.round(parsed * 2) / 2)) : null;
    onConfirm(wine, selectedSlots, count, tastingNote, score);
  };

  const selectedInActiveZone = activeZone
    ? selectedSlots.filter((s) => s.zoneName === activeZone.nom)
    : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-0 md:p-4 bg-black/82 backdrop-blur-[3px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Confirmer la sortie de ${wine.nom}`}
        onClick={(e) => e.stopPropagation()}
        className="w-full h-full md:h-auto md:max-h-[92vh] md:max-w-2xl bg-cellar-surface md:border md:border-cellar-border md:rounded-2xl flex flex-col shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 md:px-6 py-4 border-b border-cellar-border-soft flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-cellar-gold">
              <WineIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="font-medium">Confirmer la consommation</span>
            </div>
            <h2 className="font-serif text-xl sm:text-2xl font-semibold text-cellar-text truncate mt-0.5">
              {wine.nom}
              {wine.millesime ? (
                <span className="font-mono text-base font-normal text-cellar-gold ml-2">
                  {wine.millesime}
                </span>
              ) : null}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la confirmation"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-cellar-muted hover:text-cellar-text hover:bg-cellar-hover transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex-1 flex flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto px-5 md:px-6 py-4 space-y-4">
            {/* Voice command context & stock-limit notice */}
            {voiceCommandTranscript && (
              <div className="rounded-xl border border-cellar-gold/35 bg-cellar-elevated px-3.5 py-2.5 space-y-1">
                <div className="flex items-center gap-2 text-xs text-cellar-gold-soft">
                  <Mic className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    Commande vocale : « {voiceCommandTranscript} »
                  </span>
                </div>
                {initialCount > wine.stock && (
                  <p className="text-[11px] text-[#755419] dark:text-[#e6c79c] flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 text-[#c98b2c] dark:text-[#f0b260]" aria-hidden="true" />
                    <span>
                      Vous avez demandé {initialCount} bouteilles — stock actuel : {wine.stock} (toutes sélectionnées).
                    </span>
                  </p>
                )}
              </div>
            )}

            {/* Wine summary + Quantity to take out */}
            <div className="rounded-xl border border-cellar-border bg-cellar-elevated/70 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <WineBottleThumb wine={wine} size="xs" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs">
                    <span className={colorToken.textAccent}>{wine.couleur}</span>
                    {wine.appellation && (
                      <>
                        <span className="text-cellar-muted">·</span>
                        <span className="text-cellar-secondary truncate">{wine.appellation}</span>
                      </>
                    )}
                  </div>
                  <p className="text-xs text-cellar-secondary mt-0.5 tabular-nums">
                    Stock actuel : <strong className="text-cellar-text font-mono">{wine.stock}</strong>
                    {matchingSlots.length > 0 && (
                      <span className="text-cellar-muted"> · {matchingSlots.length} placée{matchingSlots.length > 1 ? 's' : ''}</span>
                    )}
                    {unplacedCount > 0 && (
                      <span className="text-cellar-muted"> · {unplacedCount} à placer</span>
                    )}
                  </p>
                </div>
              </div>

              {/* Quantity stepper */}
              <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
                <span className="text-xs text-cellar-muted">Sortir</span>
                <div className="inline-flex items-center rounded-full border border-cellar-border bg-cellar-surface">
                  <button
                    type="button"
                    disabled={count <= 1}
                    onClick={() => handleCountDelta(-1)}
                    aria-label="Diminuer le nombre de bouteilles à sortir"
                    className="w-8 h-8 flex items-center justify-center text-cellar-secondary hover:text-cellar-text disabled:opacity-35 cursor-pointer"
                  >
                    <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <span
                    data-testid="consume-quantity-value"
                    className="w-7 text-center font-mono text-sm font-semibold text-cellar-text tabular-nums"
                  >
                    {count}
                  </span>
                  <button
                    type="button"
                    disabled={count >= maxStock}
                    onClick={() => handleCountDelta(1)}
                    aria-label="Augmenter le nombre de bouteilles à sortir"
                    className="w-8 h-8 flex items-center justify-center text-cellar-secondary hover:text-cellar-text disabled:opacity-35 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>

            {/* Pointed slots summary */}
            <div className="rounded-xl border border-amber-300 dark:border-[#c9a86c]/40 bg-amber-50/75 dark:bg-[#1b1f27] px-4 py-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-cellar-gold-soft">
                  <MapPin className="w-4 h-4 text-[#b37417] dark:text-[#f0b260] shrink-0" aria-hidden="true" />
                  <span>
                    {selectedSlots.length > 0
                      ? selectedSlots.length === 1
                        ? 'Emplacement pointé à prélever :'
                        : `${selectedSlots.length} emplacements pointés à prélever :`
                      : 'Bouteille prélevée hors plan (« À placer »)'}
                  </span>
                </span>
                {matchingSlots.length > 1 && (
                  <span className="text-[11px] text-cellar-muted">
                    Touchez une bouteille sur le casier pour changer
                  </span>
                )}
              </div>

              {(selectedSlots.length > 0 || unplacedTaken > 0) && (
                <div className="flex flex-wrap items-center gap-2">
                  {selectedSlots.map((s, idx) => (
                    <button
                      key={coordKey(s)}
                      type="button"
                      onClick={() => setActiveZoneName(s.zoneName)}
                      className="px-2.5 py-1 rounded-lg bg-cellar-bordeaux text-[#fffaf5] border border-cellar-bordeaux text-xs font-mono tabular-nums inline-flex items-center gap-1.5 hover:bg-cellar-bordeaux-hover transition-colors cursor-pointer"
                    >
                      <span className="text-[#f4cf86] font-semibold">
                        {selectedSlots.length > 1 ? `#${idx + 1}` : '↓'}
                      </span>
                      <span>
                        {s.zoneName} · L{s.ligne} C{s.colonne}
                      </span>
                    </button>
                  ))}
                  {unplacedTaken > 0 && (
                    <span className="px-2.5 py-1 rounded-lg bg-cellar-surface border border-cellar-border text-xs text-cellar-secondary inline-flex items-center gap-1.5">
                      <Package className="w-3.5 h-3.5 text-cellar-gold" aria-hidden="true" />
                      <span>
                        {unplacedTaken} hors plan (« À placer »)
                      </span>
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Casier tabs + Rack pointer grid */}
            {matchingSlots.length > 0 && activeZone ? (
              <div className="space-y-3">
                {relevantZones.length > 1 && (
                  <div className="flex flex-wrap gap-2">
                    {relevantZones.map((z) => {
                      const inZone = matchingByZone.get(z.nom)?.length ?? 0;
                      const pickedInZone = selectedSlots.filter((s) => s.zoneName === z.nom).length;
                      const isActive = activeZone.id === z.id;
                      return (
                        <button
                          key={z.id}
                          type="button"
                          onClick={() => setActiveZoneName(z.nom)}
                          className={`px-3 py-1.5 rounded-xl border text-xs transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-cellar-surface border-cellar-gold text-cellar-text font-medium shadow-xs'
                              : 'bg-cellar-elevated border-cellar-border text-cellar-secondary hover:text-cellar-text'
                          }`}
                        >
                          <span className="font-medium">{z.nom}</span>
                          <span className="font-mono text-[11px] text-cellar-muted ml-1.5">
                            ({inZone})
                          </span>
                          {pickedInZone > 0 && (
                            <span className="ml-1.5 font-mono text-[10px] px-1.5 py-0.5 rounded bg-cellar-bordeaux text-[#fffaf5]">
                              -{pickedInZone}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="rack-cabinet rounded-2xl p-3 sm:p-4 overflow-x-auto">
                  <div aria-hidden="true" className="rack-led-bar h-[2px] w-full rounded-full mb-3" />
                  <div
                    className="grid gap-x-1.5 gap-y-1 mx-auto w-fit max-w-full"
                    style={{
                      gridTemplateColumns: `20px repeat(${activeZone.colonnes}, minmax(40px, 48px))`,
                    }}
                    data-testid="consume-rack-pointer"
                  >
                    <div />
                    {Array.from({ length: activeZone.colonnes }, (_, ci) => (
                      <div
                        key={`cc-${ci + 1}`}
                        className="text-center text-[10px] font-mono tabular-nums text-[#a69a8a]"
                      >
                        C{ci + 1}
                      </div>
                    ))}

                    {Array.from({ length: activeZone.lignes }, (_, ri) => {
                      const ligne = ri + 1;
                      return (
                        <div key={`crow-${ligne}`} className="contents">
                          <div className="flex items-center justify-center text-[10px] font-mono tabular-nums text-[#a69a8a]">
                            L{ligne}
                          </div>
                          {Array.from({ length: activeZone.colonnes }, (_, ci) => {
                            const colonne = ci + 1;
                            const slot = zoneSlotsMap.get(`${ligne}:${colonne}`);
                            const slotWine = slot ? winesById.get(slot.idVin) : undefined;
                            const isTargetWine = Boolean(slot && slot.idVin === wine.idVin);
                            const order = slot
                              ? selectedSlotOrder.get(
                                  coordKey({
                                    zoneName: slot.zoneName,
                                    ligne: slot.ligne,
                                    colonne: slot.colonne,
                                  })
                                )
                              : undefined;

                            if (isTargetWine && slot) {
                              const isPointed = Boolean(order);
                              return (
                                <div
                                  key={`${ligne}:${colonne}`}
                                  className={`h-[44px] sm:h-[48px] flex items-center justify-center relative ${
                                    isPointed
                                      ? 'rack-cubby-active ring-1 ring-[#f0b260]/70'
                                      : 'rack-cubby'
                                  }`}
                                >
                                  <span aria-hidden="true" className="rack-cubby-cavity" />
                                  <button
                                    type="button"
                                    onClick={() => handleToggleWineSlot(slot)}
                                    aria-label={`${wine.nom} ${activeZone.nom} L${ligne} C${colonne}${
                                      isPointed ? ` — pointé pour sortie (-${order})` : ' — sélectionner pour sortie'
                                    }`}
                                    aria-pressed={isPointed}
                                    className={`bottle-end relative z-10 w-[34px] h-[34px] sm:w-[38px] sm:h-[38px] rounded-full flex items-center justify-center cursor-pointer transition-all duration-150 ${
                                      isPointed
                                        ? 'slot-highlighted scale-110 ring-2 ring-[#f0b260] z-20'
                                        : 'opacity-85 hover:opacity-100 hover:scale-105 ring-1 ring-[#e3c994]/45'
                                    }`}
                                  >
                                    <RackBottleVisual
                                      color={wine.couleur}
                                      millesime={wine.millesime}
                                      size="compact"
                                    />

                                    {isPointed && (
                                      <span
                                        aria-hidden="true"
                                        className="absolute -top-2 -right-2 z-20 min-w-[18px] h-[18px] px-1 rounded-full bg-[#dfb976] text-[#14171d] font-mono text-[10px] font-bold flex items-center justify-center shadow-md border border-[#171b22]"
                                      >
                                        {selectedSlots.length > 1 ? `-${order}` : (
                                          <ArrowDown className="w-2.5 h-2.5 stroke-[2.75]" />
                                        )}
                                      </span>
                                    )}
                                  </button>
                                </div>
                              );
                            }

                            if (slot && slotWine) {
                              return (
                                <div
                                  key={`${ligne}:${colonne}`}
                                  title={`${slotWine.nom} ${slotWine.millesime ?? ''}`}
                                  className="rack-cubby h-[44px] sm:h-[48px] flex items-center justify-center relative"
                                >
                                  <span aria-hidden="true" className="rack-cubby-cavity" />
                                  <span className="relative z-10 w-[30px] h-[30px] sm:w-[34px] sm:h-[34px] rounded-full flex items-center justify-center opacity-25 saturate-50">
                                    <RackBottleVisual
                                      color={slotWine.couleur}
                                      millesime={slotWine.millesime}
                                      size="compact"
                                      dimmed
                                    />
                                  </span>
                                </div>
                              );
                            }

                            return (
                              <div
                                key={`${ligne}:${colonne}`}
                                className="rack-cubby h-[44px] sm:h-[48px] opacity-70"
                              >
                                <span aria-hidden="true" className="rack-cubby-cavity" />
                              </div>
                            );
                          })}
                          <div aria-hidden="true" className="rack-shelf-ledge col-start-2 -col-end-1" />
                        </div>
                      );
                    })}
                  </div>
                </div>

                {selectedInActiveZone.length === 0 && selectedSlots.length > 0 && (
                  <p className="text-[11px] text-cellar-muted text-center">
                    La bouteille pointée se trouve dans{' '}
                    <button
                      type="button"
                      onClick={() => setActiveZoneName(selectedSlots[0].zoneName)}
                      className="text-cellar-gold underline cursor-pointer"
                    >
                      {selectedSlots[0].zoneName}
                    </button>
                    .
                  </p>
                )}
              </div>
            ) : null}

            {/* Optional quick tasting note & /20 score */}
            <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_120px] gap-3">
              <div>
                <label htmlFor="consume-tasting-note" className="block text-xs text-cellar-secondary mb-1">
                  Note de dégustation / occasion (optionnel)
                </label>
                <input
                  id="consume-tasting-note"
                  type="text"
                  value={tastingNote}
                  onChange={(e) => setTastingNote(e.target.value)}
                  placeholder="Ex : Ouvert avec une côte de bœuf — à point"
                  className="w-full min-h-[42px] rounded-xl bg-cellar-input border border-cellar-border focus:border-cellar-gold focus:outline-none px-3.5 py-2 text-sm text-cellar-text placeholder:text-cellar-muted transition-colors"
                />
              </div>
              <div>
                <label htmlFor="consume-tasting-score" className="block text-xs text-cellar-secondary mb-1">
                  Note (/20)
                </label>
                <input
                  id="consume-tasting-score"
                  type="number"
                  min={0}
                  max={20}
                  step={0.5}
                  value={tastingScore}
                  onChange={(e) => setTastingScore(e.target.value)}
                  placeholder="Ex : 17"
                  className="w-full min-h-[42px] rounded-xl bg-cellar-input border border-cellar-border focus:border-cellar-gold focus:outline-none px-3.5 py-2 text-sm font-mono tabular-nums text-cellar-text placeholder:text-cellar-muted transition-colors"
                />
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="px-5 md:px-6 py-4 border-t border-cellar-border-soft bg-cellar-elevated/60 flex items-center justify-between gap-3 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-4 rounded-full text-sm text-cellar-secondary hover:text-cellar-text transition-colors cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="min-h-[42px] px-5 rounded-full bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover text-sm font-medium text-[#fffaf5] inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Check className="w-4 h-4" aria-hidden="true" />
              <span>
                Confirmer la sortie ({count === 1 ? '-1 bouteille' : `-${count} bouteilles`})
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
