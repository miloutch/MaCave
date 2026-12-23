import { useState, useEffect, useRef } from 'react';
import {
  X,
  Wine as WineIcon,
  ArrowRightLeft,
  Sparkles,
  Pencil,
  Trash2,
  MapPin,
  Minus,
  Plus,
  Camera,
  ImagePlus,
  RefreshCw,
  ExternalLink,
} from 'lucide-react';
import type { CellarSlot, Producer, Wine } from '../types/cellar';
import { getMaturityStatus, MATURITY_LABELS } from '../utils/plocParser';
import {
  formatEuro,
  formatShortDate,
  formatSignedEuro,
  formatSignedPct,
  WINE_COLOR_TOKENS,
} from '../utils/wineTheme';
import { readImageAsDataUrl } from '../utils/geminiClient';
import { getBottleFormatBadge } from '../utils/winePhoto';
import { WineBottleThumb } from './WineBottleThumb';

interface BottleDrawerProps {
  wine: Wine | null;
  slot: CellarSlot | null;
  matchingSlotCount?: number;
  matchingZonesSummary?: string;
  producer?: Producer;
  onClose: () => void;
  onLocateInRacks?: (wine: Wine) => void;
  onConsume: (wine: Wine, slot?: CellarSlot) => void;
  onRestock: (wine: Wine, addCount?: number) => void;
  onStartMove: (slot: CellarSlot) => void;
  onEnrich: (wine: Wine) => void;
  onEdit: (wine: Wine) => void;
  onDelete: (wine: Wine) => void;
  onUpdatePhoto: (wine: Wine, photoUrl: string, photoSource?: 'manual' | 'web' | 'studio', photoSourceDomain?: string) => void;
  onOpenRealPhotoPicker: (wine: Wine) => void;
  onRefreshPrice?: (wine: Wine) => void;
  refreshingPrice?: boolean;
}

export function BottleDrawer({
  wine,
  slot,
  matchingSlotCount = 0,
  matchingZonesSummary,
  producer,
  onClose,
  onLocateInRacks,
  onConsume,
  onRestock,
  onStartMove,
  onEnrich,
  onEdit,
  onDelete,
  onUpdatePhoto,
  onOpenRealPhotoPicker,
  onRefreshPrice,
  refreshingPrice = false,
}: BottleDrawerProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setConfirmDelete(false);
  }, [wine?.idVin, slot?.zoneName, slot?.ligne, slot?.colonne]);

  useEffect(() => {
    if (!wine) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [wine, onClose]);

  if (!wine) return null;

  const colorToken = WINE_COLOR_TOKENS[wine.couleur];
  const maturity = getMaturityStatus(wine.apogee);
  const formatBadge = getBottleFormatBadge(wine.formatBouteille);
  const hasAiAdviceSection = Boolean(
    wine.aiDecantingAdvice || (wine.aiFoodPairings && wine.aiFoodPairings.length > 0)
  );

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await readImageAsDataUrl(file, 900);
      onUpdatePhoto(wine, dataUrl, 'manual', undefined);
    } catch {
      // silent
    }
    e.target.value = '';
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-end md:items-stretch md:justify-end bg-black/70 backdrop-blur-[3px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Fiche de ${wine.nom}`}
        onClick={(e) => e.stopPropagation()}
        className="w-full md:w-[460px] max-h-[96dvh] md:max-h-full md:h-full bg-[#12100e] border-t md:border-t-0 md:border-l border-white/[0.07] rounded-t-3xl md:rounded-none shadow-2xl overflow-y-auto overscroll-contain flex flex-col"
      >
        {/* Slim sticky header bar (only grab handle + metadata + close button) */}
        <div className="sticky top-0 z-10 bg-[#1a1613]/95 backdrop-blur-md border-b border-white/[0.06] px-5 sm:px-6">
          <div className="md:hidden pt-2.5 pb-1 flex justify-center">
            <div className="w-10 h-1 bg-white/[0.16] rounded-full" />
          </div>
          <div className="flex items-center justify-between gap-2 min-h-[48px] py-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#a89c8f] min-w-0">
              <span className={`font-medium ${colorToken.textAccent}`}>{wine.couleur}</span>
              {wine.millesime && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-[#f4efe8]">{wine.millesime}</span>
                </>
              )}
              {formatBadge && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#e3c994]">{formatBadge.label}</span>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer la fiche"
              className="-mr-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[#9a8d80] hover:text-[#f4efe8] hover:bg-white/[0.06] transition-colors shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Editorial hero with bottle studio photo */}
        <div className="relative px-5 sm:px-6 py-5 border-b border-white/[0.06] flex items-start gap-4 sm:gap-5 bg-gradient-to-b from-[#1a1613] to-[#12100e]">
          <div className="relative group shrink-0">
            <WineBottleThumb wine={wine} size="hero" className="shadow-xl" />
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              aria-label="Changer la photo de la bouteille"
              title="Importer votre photo"
              className="absolute bottom-1.5 right-1.5 w-8 h-8 rounded-full bg-black/75 border border-white/15 text-[#f4efe8] flex items-center justify-center opacity-85 hover:opacity-100 transition-opacity cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handlePhotoUpload}
              className="hidden"
            />
          </div>

          <div className="min-w-0 flex-1 pt-0.5">
            <h2 className="font-serif text-[25px] sm:text-[26px] leading-[1.15] text-[#f4efe8] font-medium">
              {wine.nom}
            </h2>
            {wine.producteur && (
              <p className="text-sm text-[#c9a86c] mt-1">{wine.producteur}</p>
            )}
            <p className="text-xs text-[#a89c8f] mt-2">
              {[wine.appellation, wine.region].filter(Boolean).join(' · ') || wine.pays || 'Cave'}
            </p>
            {wine.note !== null && (
              <p className="font-mono text-xs tabular-nums text-[#e3c994] mt-2">
                Note {String(wine.note).replace('.', ',')}/20
              </p>
            )}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2.5">
              <button
                type="button"
                onClick={() => onOpenRealPhotoPicker(wine)}
                className="min-h-[32px] text-[11px] font-medium text-[#d9bd86] hover:text-[#f4efe8] inline-flex items-center gap-1 cursor-pointer"
              >
                <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {wine.photoSource === 'web'
                    ? 'Changer la vraie étiquette'
                    : 'Trouver la vraie photo'}
                </span>
              </button>
              {wine.photoSource === 'web' && wine.photoSourceDomain && (
                <span className="text-[11px] text-[#9a8d80] truncate max-w-[160px]">
                  {wine.photoSourceDomain}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Full wine details flowing directly without cramped inner scroll box */}
        <div className="px-5 sm:px-6 py-5 space-y-5 flex-1">
          {/* Location & stock row */}
          <div className="flex items-center justify-between gap-3 pb-4 border-b border-white/[0.06] text-xs">
            <div className="flex items-center gap-2 text-[#e6dfd5] min-w-0">
              <MapPin className="w-3.5 h-3.5 text-[#c9a86c] shrink-0" aria-hidden="true" />
              <span className="font-mono tabular-nums truncate">
                {matchingZonesSummary
                  ? matchingZonesSummary
                  : slot
                    ? `${slot.zoneName} · L${slot.ligne} C${slot.colonne}`
                    : 'Non placé sur le plan'}
              </span>
            </div>
            <div className="text-[#a89c8f] tabular-nums shrink-0">
              Stock <strong className="text-[#f4efe8] font-mono ml-1">{wine.stock}</strong>
            </div>
          </div>

          {/* Maturity status & single AI notice if no advice section below */}
          {(maturity !== 'unknown' || (wine.aiEnriched && !hasAiAdviceSection)) && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              {maturity !== 'unknown' && (
                <span
                  className={
                    maturity === 'past'
                      ? 'text-[#f094a3] font-medium'
                      : maturity === 'to_drink'
                        ? 'text-[#f0b260] font-medium'
                        : maturity === 'peak'
                          ? 'text-[#e3c994] font-medium'
                          : 'text-[#a89c8f]'
                  }
                >
                  {maturity === 'past' && '! '}
                  {maturity === 'to_drink' && '◆ '}
                  {maturity === 'peak' && '◇ '}
                  {MATURITY_LABELS[maturity]}
                  {wine.apogee ? ` (${wine.apogee})` : ''}
                </span>
              )}
              {wine.aiEnriched && !hasAiAdviceSection && (
                <span className="text-[#9a8d80] italic">Estimation à vérifier</span>
              )}
            </div>
          )}

          {/* Specs grid */}
          <dl className="grid grid-cols-2 gap-x-5 gap-y-4 text-sm">
            <div className="col-span-2">
              <dt className="text-[11px] text-[#9a8d80]">Cépages</dt>
              <dd className="text-[#f4efe8] mt-0.5 text-[13px]">{wine.cepages || '—'}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-[#9a8d80]">T° de service</dt>
              <dd className="text-[#f4efe8] mt-0.5 text-[13px] tabular-nums">{wine.tempService || '—'}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-[#9a8d80]">Apogée</dt>
              <dd className="text-[#f4efe8] mt-0.5 font-mono tabular-nums text-xs">
                {wine.apogee || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-[#9a8d80]">Degré d’alcool</dt>
              <dd className="text-[#f4efe8] mt-0.5 font-mono tabular-nums text-xs">
                {wine.degreAlcool !== null ? `${String(wine.degreAlcool).replace('.', ',')} %` : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-[#9a8d80]">Estimation actuelle</dt>
              <dd className="text-[#f4efe8] mt-0.5 font-mono tabular-nums text-xs space-y-1">
                <div>{wine.estimation !== null ? formatEuro(wine.estimation) : '—'}</div>
                {wine.prixAchat !== null && wine.prixAchat !== undefined && (
                  <div className="text-[11px] text-[#9a8d80]">
                    Achat : {formatEuro(wine.prixAchat)}
                  </div>
                )}
                {wine.estimation !== null &&
                  wine.estimation > 0 &&
                  wine.prixAchat !== null &&
                  wine.prixAchat !== undefined &&
                  wine.prixAchat > 0 && (() => {
                    const deltaUnit = wine.estimation - wine.prixAchat;
                    const deltaPct = (deltaUnit / wine.prixAchat) * 100;
                    const deltaTotal = deltaUnit * Math.max(0, wine.stock);
                    const tone =
                      deltaUnit > 0.005
                        ? 'text-[#8fd1a6]'
                        : deltaUnit < -0.005
                          ? 'text-[#f094a3]'
                          : 'text-[#9a8d80]';
                    return (
                      <div className={`text-[11px] ${tone}`}>
                        {formatSignedEuro(deltaUnit)} ({formatSignedPct(deltaPct)})
                        {wine.stock > 1 && Math.abs(deltaUnit) >= 0.01 && (
                          <span className="block text-[10px] opacity-90">
                            {formatSignedEuro(deltaTotal)} sur {wine.stock} bt
                          </span>
                        )}
                      </div>
                    );
                  })()}
                {wine.estimationSourceUrl && (
                  <div className="font-sans pt-0.5 text-[10px] text-[#9a8d80] leading-snug space-y-0.5">
                    <a
                      href={wine.estimationSourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#d9bd86] hover:text-[#f4efe8] transition-colors max-w-full"
                    >
                      <span className="truncate">{wine.estimationSourceLabel || 'Voir la source'}</span>
                      <ExternalLink className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                    </a>
                    {wine.estimationUpdatedAt && (
                      <div className="opacity-80">
                        Màj {formatShortDate(wine.estimationUpdatedAt)}
                      </div>
                    )}
                  </div>
                )}
                {onRefreshPrice && (
                  <button
                    type="button"
                    disabled={refreshingPrice}
                    onClick={() => onRefreshPrice(wine)}
                    className="font-sans mt-1 inline-flex items-center gap-1.5 text-[11px] font-medium text-[#d9bd86] hover:text-[#f4efe8] disabled:opacity-55 disabled:cursor-wait cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3 h-3 shrink-0 ${refreshingPrice ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>
                      {refreshingPrice ? 'Recherche…' : 'Actualiser le prix (web)'}
                    </span>
                  </button>
                )}
              </dd>
            </div>
            {wine.classement && (
              <div>
                <dt className="text-[11px] text-[#9a8d80]">Classement</dt>
                <dd className="text-[#f4efe8] mt-0.5 text-[13px]">{wine.classement}</dd>
              </div>
            )}
            <div>
              <dt className="text-[11px] text-[#9a8d80]">Format</dt>
              <dd className="text-[#f4efe8] mt-0.5 text-[13px]">{wine.formatBouteille || '75 cl'}</dd>
            </div>
          </dl>

          {/* Tasting notes */}
          {(wine.commentaires || wine.tags) && (
            <div className="pt-4 border-t border-white/[0.06] space-y-2">
              {wine.commentaires && (
                <>
                  <h3 className="text-[11px] text-[#9a8d80]">Notes de dégustation</h3>
                  <p className="text-sm text-[#e6dfd5] leading-relaxed">{wine.commentaires}</p>
                </>
              )}
              {wine.tags && (
                <p className="text-xs text-[#9a8d80] pt-0.5">{wine.tags}</p>
              )}
            </div>
          )}

          {/* AI enrichment details (single notice) */}
          {hasAiAdviceSection && (
            <div className="pt-4 border-t border-white/[0.06] space-y-2 text-xs text-[#b8aca0]">
              <h3 className="text-[11px] text-[#c9a86c] flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                Conseils de service (estimation à vérifier)
              </h3>
              {wine.aiDecantingAdvice && (
                <p className="leading-relaxed">
                  <strong className="text-[#f4efe8] font-medium">Carafage : </strong>
                  {wine.aiDecantingAdvice}
                </p>
              )}
              {wine.aiFoodPairings && wine.aiFoodPairings.length > 0 && (
                <p className="leading-relaxed">
                  <strong className="text-[#f4efe8] font-medium">Accords : </strong>
                  {wine.aiFoodPairings.join(' · ')}
                </p>
              )}
            </div>
          )}

          {/* Producer */}
          {producer && (
            <div className="pt-4 border-t border-white/[0.06] space-y-1 text-xs text-[#a89c8f]">
              <h3 className="text-[11px] text-[#9a8d80] mb-1">Domaine</h3>
              <p className="text-sm text-[#f4efe8]">{producer.nom}</p>
              {(producer.ville || producer.codePostal) && (
                <p>{[producer.adresse, producer.codePostal, producer.ville].filter(Boolean).join(', ')}</p>
              )}
              {(producer.telephone || producer.email) && (
                <p>{[producer.telephone, producer.email].filter(Boolean).join(' · ')}</p>
              )}
            </div>
          )}
        </div>

        {/* Actions flowing naturally at the bottom of the sheet (not blocking the details) */}
        <div className="p-5 sm:p-6 border-t border-white/[0.06] bg-[#0e0c0b] space-y-2.5 mt-auto">
          {onLocateInRacks && matchingSlotCount > 0 && (
            <button
              type="button"
              onClick={() => onLocateInRacks(wine)}
              className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-full border border-[#c9a86c]/55 bg-[#241c13] hover:bg-[#31261a] text-[#e3c994] text-sm font-medium transition-colors cursor-pointer"
            >
              <MapPin className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Localiser dans les casiers ({matchingSlotCount})</span>
            </button>
          )}

          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
            <button
              type="button"
              disabled={wine.stock <= 0}
              onClick={() => onConsume(wine, slot ?? undefined)}
              className="min-h-[44px] flex items-center justify-center gap-2 rounded-full bg-[#7c2434] hover:bg-[#932c3f] disabled:opacity-40 disabled:cursor-not-allowed text-[#f4efe8] text-sm font-medium transition-colors cursor-pointer px-4"
            >
              <Minus className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Sortir (-1)</span>
            </button>
            <button
              type="button"
              onClick={() => onRestock(wine, 1)}
              aria-label={`Racheter 1 bouteille de ${wine.nom}`}
              title="Ajouter 1 bouteille (+1 / rachat)"
              className="min-h-[44px] px-4 flex items-center justify-center gap-1.5 rounded-full border border-[#c9a86c]/50 bg-[#1e1812] hover:bg-[#2a2118] text-[#e3c994] text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>+1</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {slot && (
              <button
                type="button"
                onClick={() => onStartMove(slot)}
                className="min-h-[42px] flex items-center justify-center gap-1.5 rounded-full border border-white/[0.09] bg-white/[0.03] hover:bg-white/[0.07] text-[#f4efe8] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                <ArrowRightLeft className="w-3.5 h-3.5 text-[#c9a86c]" aria-hidden="true" />
                <span>Déplacer</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onEnrich(wine)}
              className={`${slot ? '' : 'col-span-2'} min-h-[42px] flex items-center justify-center gap-1.5 rounded-full border border-[#c9a86c]/35 bg-[#1b1610] hover:bg-[#261f16] text-[#e3c994] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap`}
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Compléter la fiche</span>
            </button>
          </div>

          {!confirmDelete ? (
            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => onEdit(wine)}
                className="min-h-[40px] flex items-center gap-1.5 text-xs text-[#a89c8f] hover:text-[#f4efe8] px-1 transition-colors cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Modifier</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="min-h-[40px] flex items-center gap-1.5 text-xs text-[#e08b97] hover:text-[#f6aab5] px-1 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Supprimer</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#302022]">
              <span className="text-xs text-[#f094a3] flex items-center gap-1">
                <WineIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Supprimer la référence ?
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="min-h-[38px] px-3 text-xs text-[#a89c8f] hover:text-[#f4efe8] cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(wine)}
                  className="min-h-[38px] px-3.5 text-xs rounded-full bg-[#8a263a] hover:bg-[#a62e46] text-[#f4efe8] font-medium cursor-pointer"
                >
                  Confirmer
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
