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
      className="fixed inset-0 z-40 flex items-end md:items-stretch md:justify-end bg-black/55 dark:bg-black/75 backdrop-blur-[3px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Fiche de ${wine.nom}`}
        onClick={(e) => e.stopPropagation()}
        className="w-full md:w-[460px] max-h-[96dvh] md:max-h-full md:h-full bg-cellar-surface border-t md:border-t-0 md:border-l border-cellar-border rounded-t-3xl md:rounded-none shadow-2xl overflow-y-auto overscroll-contain flex flex-col"
      >
        {/* Slim sticky header bar (only grab handle + metadata + close button) */}
        <div className="sticky top-0 z-10 bg-cellar-elevated/95 backdrop-blur-md border-b border-cellar-border-soft px-5 sm:px-6">
          <div className="md:hidden pt-2.5 pb-1 flex justify-center">
            <div className="w-10 h-1 bg-cellar-border rounded-full" />
          </div>
          <div className="flex items-center justify-between gap-2 min-h-[48px] py-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-cellar-muted min-w-0">
              <span className={`font-medium ${colorToken.textAccent}`}>{wine.couleur}</span>
              {wine.millesime && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-cellar-text font-medium">{wine.millesime}</span>
                </>
              )}
              {formatBadge && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-cellar-gold">{formatBadge.label}</span>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer la fiche"
              className="-mr-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-cellar-muted hover:text-cellar-text hover:bg-cellar-hover transition-colors shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Editorial hero with bottle studio photo */}
        <div className="relative px-5 sm:px-6 py-5 border-b border-cellar-border-soft flex items-start gap-4 sm:gap-5 bg-gradient-to-b from-cellar-elevated/60 to-cellar-surface">
          <div className="relative group shrink-0">
            <WineBottleThumb wine={wine} size="hero" className="shadow-lg" />
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              aria-label="Changer la photo de la bouteille"
              title="Importer votre photo"
              className="absolute bottom-1.5 right-1.5 w-8 h-8 rounded-full bg-black/75 border border-white/20 text-[#fffaf5] flex items-center justify-center opacity-85 hover:opacity-100 transition-opacity cursor-pointer"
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
            <h2 className="font-serif text-[25px] sm:text-[26px] leading-[1.15] text-cellar-text font-medium">
              {wine.nom}
            </h2>
            {wine.producteur && (
              <p className="text-sm text-cellar-gold mt-1 font-medium">{wine.producteur}</p>
            )}
            <p className="text-xs text-cellar-muted mt-2">
              {[wine.appellation, wine.region].filter(Boolean).join(' · ') || wine.pays || 'Cave'}
            </p>
            {wine.note !== null && (
              <p className="font-mono text-xs tabular-nums text-cellar-gold font-medium mt-2">
                Note {String(wine.note).replace('.', ',')}/20
              </p>
            )}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2.5">
              <button
                type="button"
                onClick={() => onOpenRealPhotoPicker(wine)}
                className="min-h-[32px] text-[11px] font-medium text-cellar-gold hover:text-cellar-text inline-flex items-center gap-1 cursor-pointer"
              >
                <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {wine.photoSource === 'web'
                    ? 'Changer la vraie étiquette'
                    : 'Trouver la vraie photo'}
                </span>
              </button>
              {wine.photoSource === 'web' && wine.photoSourceDomain && (
                <span className="text-[11px] text-cellar-muted truncate max-w-[160px]">
                  {wine.photoSourceDomain}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Full wine details flowing directly without cramped inner scroll box */}
        <div className="px-5 sm:px-6 py-5 space-y-5 flex-1">
          {/* Location & stock row */}
          <div className="flex items-center justify-between gap-3 pb-4 border-b border-cellar-border-soft text-xs">
            <div className="flex items-center gap-2 text-cellar-secondary min-w-0">
              <MapPin className="w-3.5 h-3.5 text-cellar-gold shrink-0" aria-hidden="true" />
              <span className="font-mono tabular-nums truncate">
                {matchingZonesSummary
                  ? matchingZonesSummary
                  : slot
                    ? `${slot.zoneName} · L${slot.ligne} C${slot.colonne}`
                    : 'Non placé sur le plan'}
              </span>
            </div>
            <div className="text-cellar-muted tabular-nums shrink-0">
              Stock <strong className="text-cellar-text font-mono ml-1">{wine.stock}</strong>
            </div>
          </div>

          {/* Maturity status & single AI notice if no advice section below */}
          {(maturity !== 'unknown' || (wine.aiEnriched && !hasAiAdviceSection)) && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              {maturity !== 'unknown' && (
                <span
                  className={
                    maturity === 'past'
                      ? 'text-[#a32037] dark:text-[#f094a3] font-medium'
                      : maturity === 'to_drink'
                        ? 'text-[#9a5b13] dark:text-[#f0b260] font-medium'
                        : maturity === 'peak'
                          ? 'text-cellar-gold font-medium'
                          : 'text-cellar-muted'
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
                <span className="text-cellar-muted italic">Estimation à vérifier</span>
              )}
            </div>
          )}

          {/* Specs grid */}
          <dl className="grid grid-cols-2 gap-x-5 gap-y-4 text-sm">
            <div className="col-span-2">
              <dt className="text-[11px] text-cellar-muted">Cépages</dt>
              <dd className="text-cellar-text mt-0.5 text-[13px]">{wine.cepages || '—'}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-cellar-muted">T° de service</dt>
              <dd className="text-cellar-text mt-0.5 text-[13px] tabular-nums">{wine.tempService || '—'}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-cellar-muted">Apogée</dt>
              <dd className="text-cellar-text mt-0.5 font-mono tabular-nums text-xs">
                {wine.apogee || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-cellar-muted">Degré d’alcool</dt>
              <dd className="text-cellar-text mt-0.5 font-mono tabular-nums text-xs">
                {wine.degreAlcool !== null ? `${String(wine.degreAlcool).replace('.', ',')} %` : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-cellar-muted">Estimation actuelle</dt>
              <dd className="text-cellar-text mt-0.5 font-mono tabular-nums text-xs space-y-1">
                <div>{wine.estimation !== null ? formatEuro(wine.estimation) : '—'}</div>
                {wine.prixAchat !== null && wine.prixAchat !== undefined && (
                  <div className="text-[11px] text-cellar-muted">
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
                        ? 'text-cellar-sage'
                        : deltaUnit < -0.005
                          ? 'text-[#a32037] dark:text-[#f094a3]'
                          : 'text-cellar-muted';
                    return (
                      <div className={`text-[11px] font-medium ${tone}`}>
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
                  <div className="font-sans pt-0.5 text-[10px] text-cellar-muted leading-snug space-y-0.5">
                    <a
                      href={wine.estimationSourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-cellar-gold hover:text-cellar-text transition-colors max-w-full"
                    >
                      <span className="truncate">{wine.estimationSourceLabel || 'Voir la source'}</span>
                      <ExternalLink className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                    </a>
                    {wine.estimationUpdatedAt && (
                      <div className="opacity-85">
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
                    className="font-sans mt-1 inline-flex items-center gap-1.5 text-[11px] font-medium text-cellar-gold hover:text-cellar-text disabled:opacity-55 disabled:cursor-wait cursor-pointer"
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
                <dt className="text-[11px] text-cellar-muted">Classement</dt>
                <dd className="text-cellar-text mt-0.5 text-[13px]">{wine.classement}</dd>
              </div>
            )}
            <div>
              <dt className="text-[11px] text-cellar-muted">Format</dt>
              <dd className="text-cellar-text mt-0.5 text-[13px]">{wine.formatBouteille || '75 cl'}</dd>
            </div>
          </dl>

          {/* Tasting notes */}
          {(wine.commentaires || wine.tags) && (
            <div className="pt-4 border-t border-cellar-border-soft space-y-2">
              {wine.commentaires && (
                <>
                  <h3 className="text-[11px] text-cellar-muted">Notes de dégustation</h3>
                  <p className="text-sm text-cellar-secondary leading-relaxed">{wine.commentaires}</p>
                </>
              )}
              {wine.tags && (
                <p className="text-xs text-cellar-muted pt-0.5">{wine.tags}</p>
              )}
            </div>
          )}

          {/* AI enrichment details (single notice) */}
          {hasAiAdviceSection && (
            <div className="pt-4 border-t border-cellar-border-soft space-y-2 text-xs text-cellar-secondary">
              <h3 className="text-[11px] text-cellar-gold font-medium flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                Conseils de service (estimation à vérifier)
              </h3>
              {wine.aiDecantingAdvice && (
                <p className="leading-relaxed">
                  <strong className="text-cellar-text font-medium">Carafage : </strong>
                  {wine.aiDecantingAdvice}
                </p>
              )}
              {wine.aiFoodPairings && wine.aiFoodPairings.length > 0 && (
                <p className="leading-relaxed">
                  <strong className="text-cellar-text font-medium">Accords : </strong>
                  {wine.aiFoodPairings.join(' · ')}
                </p>
              )}
            </div>
          )}

          {/* Producer */}
          {producer && (
            <div className="pt-4 border-t border-cellar-border-soft space-y-1 text-xs text-cellar-muted">
              <h3 className="text-[11px] text-cellar-muted mb-1">Domaine</h3>
              <p className="text-sm text-cellar-text font-medium">{producer.nom}</p>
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
        <div className="p-5 sm:p-6 border-t border-cellar-border-soft bg-cellar-elevated/55 space-y-2.5 mt-auto">
          {onLocateInRacks && matchingSlotCount > 0 && (
            <button
              type="button"
              onClick={() => onLocateInRacks(wine)}
              className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-full border border-cellar-gold/45 bg-cellar-surface hover:bg-cellar-hover text-cellar-gold text-sm font-medium transition-colors cursor-pointer"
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
              className="min-h-[44px] flex items-center justify-center gap-2 rounded-full bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover disabled:opacity-40 disabled:cursor-not-allowed text-[#fffaf5] text-sm font-medium transition-colors cursor-pointer px-4"
            >
              <Minus className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Sortir (-1)</span>
            </button>
            <button
              type="button"
              onClick={() => onRestock(wine, 1)}
              aria-label={`Racheter 1 bouteille de ${wine.nom}`}
              title="Ajouter 1 bouteille (+1 / rachat)"
              className="min-h-[44px] px-4 flex items-center justify-center gap-1.5 rounded-full border border-cellar-gold/50 bg-cellar-surface hover:bg-cellar-hover text-cellar-gold text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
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
                className="min-h-[42px] flex items-center justify-center gap-1.5 rounded-full border border-cellar-border bg-cellar-surface hover:bg-cellar-hover text-cellar-text text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                <ArrowRightLeft className="w-3.5 h-3.5 text-cellar-gold" aria-hidden="true" />
                <span>Déplacer</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onEnrich(wine)}
              className={`${slot ? '' : 'col-span-2'} min-h-[42px] flex items-center justify-center gap-1.5 rounded-full border border-cellar-gold/40 bg-cellar-surface hover:bg-cellar-hover text-cellar-gold text-xs font-medium transition-colors cursor-pointer whitespace-nowrap`}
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
                className="min-h-[40px] flex items-center gap-1.5 text-xs text-cellar-muted hover:text-cellar-text px-1 transition-colors cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Modifier</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="min-h-[40px] flex items-center gap-1.5 text-xs text-[#a32037] dark:text-[#e08b97] hover:underline px-1 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Supprimer</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-rose-200 dark:border-[#302022]">
              <span className="text-xs text-[#a32037] dark:text-[#f094a3] flex items-center gap-1">
                <WineIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Supprimer la référence ?
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="min-h-[38px] px-3 text-xs text-cellar-muted hover:text-cellar-text cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(wine)}
                  className="min-h-[38px] px-3.5 text-xs rounded-full bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover text-[#fffaf5] font-medium cursor-pointer"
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
