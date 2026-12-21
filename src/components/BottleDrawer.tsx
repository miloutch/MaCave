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
  Camera,
  ImagePlus,
} from 'lucide-react';
import type { CellarSlot, Producer, Wine } from '../types/cellar';
import { getMaturityStatus, MATURITY_LABELS } from '../utils/plocParser';
import { formatEuro, WINE_COLOR_TOKENS } from '../utils/wineTheme';
import { readImageAsDataUrl } from '../utils/geminiClient';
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
  onStartMove: (slot: CellarSlot) => void;
  onEnrich: (wine: Wine) => void;
  onEdit: (wine: Wine) => void;
  onDelete: (wine: Wine) => void;
  onUpdatePhoto: (wine: Wine, photoUrl: string, photoSource?: 'manual' | 'web' | 'studio', photoSourceDomain?: string) => void;
  onOpenRealPhotoPicker: (wine: Wine) => void;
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
  onStartMove,
  onEnrich,
  onEdit,
  onDelete,
  onUpdatePhoto,
  onOpenRealPhotoPicker,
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
        className="w-full md:w-[440px] max-h-[90vh] md:max-h-full bg-[#12100e] border-t md:border-t-0 md:border-l border-white/[0.07] rounded-t-3xl md:rounded-none flex flex-col shadow-2xl overflow-hidden"
      >
        {/* Mobile grab handle */}
        <div className="md:hidden pt-3 pb-1 flex justify-center">
          <div className="w-10 h-1 bg-white/[0.14] rounded-full" />
        </div>

        {/* Editorial hero with bottle studio photo */}
        <div className="relative px-6 pt-4 md:pt-6 pb-5 border-b border-white/[0.06] flex items-start gap-5 bg-gradient-to-b from-[#1a1613] to-[#12100e]">
          <div className="relative group shrink-0">
            <WineBottleThumb wine={wine} size="hero" className="shadow-xl" />
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              aria-label="Changer la photo de la bouteille"
              title="Importer votre photo"
              className="absolute bottom-1.5 right-1.5 w-7 h-7 rounded-full bg-black/75 border border-white/15 text-[#f4efe8] flex items-center justify-center opacity-80 hover:opacity-100 transition-opacity cursor-pointer"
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

          <div className="min-w-0 flex-1 pt-1">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-[#9e9286]">
                <span className={`font-medium ${colorToken.textAccent}`}>{wine.couleur}</span>
                {wine.millesime && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-[#f4efe8]">{wine.millesime}</span>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Fermer la fiche"
                className="-mt-1 -mr-2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full text-[#8e8276] hover:text-[#f4efe8] hover:bg-white/[0.06] transition-colors shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <h2 className="font-serif text-[26px] leading-[1.15] text-[#f4efe8] font-medium mt-1.5">
              {wine.nom}
            </h2>
            {wine.producteur && (
              <p className="text-sm text-[#c9a86c] mt-1">{wine.producteur}</p>
            )}
            <p className="text-xs text-[#9e9286] mt-2">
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
                className="text-[11px] font-medium text-[#d9bd86] hover:text-[#f4efe8] inline-flex items-center gap-1 cursor-pointer"
              >
                <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {wine.photoSource === 'web'
                    ? 'Changer la vraie étiquette'
                    : 'Trouver la vraie photo'}
                </span>
              </button>
              {wine.photoSource === 'web' && wine.photoSourceDomain && (
                <span className="text-[10px] text-[#786c61] truncate max-w-[140px]">
                  Source : {wine.photoSourceDomain}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Scrollable details */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {/* Location & stock row */}
          <div className="flex items-center justify-between gap-3 pb-4 border-b border-white/[0.06] text-xs">
            {onLocateInRacks && matchingSlotCount > 0 ? (
              <button
                type="button"
                onClick={() => onLocateInRacks(wine)}
                className="flex items-center gap-2 text-[#e3c994] hover:text-[#f4efe8] text-left transition-colors cursor-pointer min-w-0"
              >
                <MapPin className="w-3.5 h-3.5 text-[#c9a86c] shrink-0" aria-hidden="true" />
                <span className="font-mono tabular-nums truncate">
                  {matchingZonesSummary
                    ? matchingZonesSummary
                    : slot
                      ? `${slot.zoneName} · L${slot.ligne} C${slot.colonne}`
                      : 'Localiser dans les casiers'}
                </span>
              </button>
            ) : (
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
            )}
            <div className="text-[#9e9286] tabular-nums shrink-0">
              Stock <strong className="text-[#f4efe8] font-mono ml-1">{wine.stock}</strong>
            </div>
          </div>

          {/* Maturity & AI notice */}
          {(maturity !== 'unknown' || wine.aiEnriched) && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              {maturity !== 'unknown' && (
                <span
                  className={
                    maturity === 'to_drink'
                      ? 'text-[#f0b260] font-medium'
                      : maturity === 'peak'
                        ? 'text-[#e3c994] font-medium'
                        : 'text-[#9e9286]'
                  }
                >
                  {maturity === 'to_drink' && '◆ '}
                  {maturity === 'peak' && '◇ '}
                  {MATURITY_LABELS[maturity]}
                  {wine.apogee ? ` (${wine.apogee})` : ''}
                </span>
              )}
              {wine.aiEnriched && (
                <span className="text-[#8e8276] italic">Estimation IA — à vérifier</span>
              )}
            </div>
          )}

          {/* Specs grid */}
          <dl className="grid grid-cols-2 gap-x-5 gap-y-4 text-sm">
            <div className="col-span-2">
              <dt className="text-[11px] text-[#7a6f64]">Cépages</dt>
              <dd className="text-[#f4efe8] mt-0.5 text-[13px]">{wine.cepages || '—'}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-[#7a6f64]">T° de service</dt>
              <dd className="text-[#f4efe8] mt-0.5 text-[13px] tabular-nums">{wine.tempService || '—'}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-[#7a6f64]">Apogée</dt>
              <dd className="text-[#f4efe8] mt-0.5 font-mono tabular-nums text-xs">
                {wine.apogee || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-[#7a6f64]">Degré d’alcool</dt>
              <dd className="text-[#f4efe8] mt-0.5 font-mono tabular-nums text-xs">
                {wine.degreAlcool !== null ? `${String(wine.degreAlcool).replace('.', ',')} %` : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] text-[#7a6f64]">Estimation</dt>
              <dd className="text-[#f4efe8] mt-0.5 font-mono tabular-nums text-xs">
                {wine.estimation !== null ? formatEuro(wine.estimation) : '—'}
              </dd>
            </div>
            {wine.classement && (
              <div>
                <dt className="text-[11px] text-[#7a6f64]">Classement</dt>
                <dd className="text-[#f4efe8] mt-0.5 text-[13px]">{wine.classement}</dd>
              </div>
            )}
            <div>
              <dt className="text-[11px] text-[#7a6f64]">Format</dt>
              <dd className="text-[#f4efe8] mt-0.5 text-[13px]">{wine.formatBouteille || '75 cl'}</dd>
            </div>
          </dl>

          {/* Tasting notes */}
          {(wine.commentaires || wine.tags) && (
            <div className="pt-4 border-t border-white/[0.06] space-y-2">
              {wine.commentaires && (
                <>
                  <h3 className="text-[11px] text-[#7a6f64]">Notes de dégustation</h3>
                  <p className="text-sm text-[#e6dfd5] leading-relaxed">{wine.commentaires}</p>
                </>
              )}
              {wine.tags && (
                <p className="text-xs text-[#8e8276] pt-0.5">{wine.tags}</p>
              )}
            </div>
          )}

          {/* AI enrichment details */}
          {(wine.aiDecantingAdvice || (wine.aiFoodPairings && wine.aiFoodPairings.length > 0)) && (
            <div className="pt-4 border-t border-white/[0.06] space-y-2 text-xs text-[#b8aca0]">
              <h3 className="text-[11px] text-[#c9a86c] flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                Conseils de service (Estimation IA — à vérifier)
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
            <div className="pt-4 border-t border-white/[0.06] space-y-1 text-xs text-[#9e9286]">
              <h3 className="text-[11px] text-[#7a6f64] mb-1">Domaine</h3>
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

        {/* Sticky action bar */}
        <div className="p-4 md:p-5 border-t border-white/[0.06] bg-[#0e0c0b] space-y-2.5">
          {onLocateInRacks && matchingSlotCount > 0 && (
            <button
              type="button"
              onClick={() => onLocateInRacks(wine)}
              className="w-full min-h-[42px] flex items-center justify-center gap-2 rounded-full border border-[#c9a86c]/55 bg-[#241c13] hover:bg-[#31261a] text-[#e3c994] text-sm font-medium transition-colors cursor-pointer"
            >
              <MapPin className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                Localiser dans les casiers ({matchingSlotCount})
              </span>
            </button>
          )}

          <button
            type="button"
            disabled={wine.stock <= 0}
            onClick={() => onConsume(wine, slot ?? undefined)}
            className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-full bg-[#7c2434] hover:bg-[#932c3f] disabled:opacity-40 disabled:cursor-not-allowed text-[#f4efe8] text-sm font-medium transition-colors cursor-pointer"
          >
            <Minus className="w-4 h-4" aria-hidden="true" />
            <span>Sortir 1 bouteille (-1)</span>
          </button>

          <div className="grid grid-cols-2 gap-2">
            {slot && (
              <button
                type="button"
                onClick={() => onStartMove(slot)}
                className="min-h-[38px] flex items-center justify-center gap-1.5 rounded-full border border-white/[0.09] bg-white/[0.03] hover:bg-white/[0.07] text-[#f4efe8] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                <ArrowRightLeft className="w-3.5 h-3.5 text-[#c9a86c]" aria-hidden="true" />
                <span>Déplacer</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onEnrich(wine)}
              className={`${slot ? '' : 'col-span-2'} min-h-[38px] flex items-center justify-center gap-1.5 rounded-full border border-[#c9a86c]/35 bg-[#1b1610] hover:bg-[#261f16] text-[#e3c994] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap`}
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Enrichir (Gemini)</span>
            </button>
          </div>

          {!confirmDelete ? (
            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => onEdit(wine)}
                className="flex items-center gap-1.5 text-xs text-[#9e9286] hover:text-[#f4efe8] py-1 px-1 transition-colors cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Modifier</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="flex items-center gap-1.5 text-xs text-[#c77d88] hover:text-[#f29aa7] py-1 px-1 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Supprimer</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#302022]">
              <span className="text-xs text-[#e08b97] flex items-center gap-1">
                <WineIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                Supprimer la référence ?
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="px-2.5 py-1 text-xs text-[#9e9286] hover:text-[#f4efe8] cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(wine)}
                  className="px-3 py-1 text-xs rounded-full bg-[#8a263a] hover:bg-[#a62e46] text-[#f4efe8] font-medium cursor-pointer"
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
