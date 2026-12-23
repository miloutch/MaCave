import { useEffect, useState } from 'react';
import { X, Search, Loader2, Check, ExternalLink, AlertCircle } from 'lucide-react';
import type { Wine } from '../types/cellar';
import {
  downloadRealBottlePhoto,
  searchRealBottlePhotos,
  type RealPhotoCandidate,
} from '../utils/photoClient';

interface RealPhotoPickerModalProps {
  open: boolean;
  wine: Pick<Wine, 'nom' | 'producteur' | 'millesime' | 'appellation' | 'region' | 'couleur'> | null;
  onClose: () => void;
  onSelectPhoto: (dataUrl: string, domain: string) => void;
}

export function RealPhotoPickerModal({
  open,
  wine,
  onClose,
  onSelectPhoto,
}: RealPhotoPickerModalProps) {
  const [queryText, setQueryText] = useState('');
  const [loading, setLoading] = useState(false);
  const [savingIdx, setSavingIdx] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [candidates, setCandidates] = useState<RealPhotoCandidate[]>([]);

  useEffect(() => {
    if (!open || !wine) return;
    const strip = (s: string) =>
      s
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
    const prod = (wine.producteur || '').trim();
    const nom = (wine.nom || '').trim();
    const app = (wine.appellation || '').trim();
    const includeProd =
      prod && !strip(nom).includes(strip(prod)) && !strip(prod).includes(strip(nom));
    const baseLower = strip(`${includeProd ? prod : ''} ${nom}`);
    const includeApp = app && !baseLower.includes(strip(app));
    const defaultQuery = [includeProd ? prod : '', nom, includeApp ? app : '', wine.millesime]
      .filter(Boolean)
      .join(' ');
    setQueryText(defaultQuery);
    setError('');
    setCandidates([]);
    setSavingIdx(null);

    let cancelled = false;
    setLoading(true);
    searchRealBottlePhotos(wine, 12)
      .then((list) => {
        if (cancelled) return;
        setCandidates(list);
        if (list.length === 0) {
          setError('Aucune photo de bouteille trouvée pour cette référence.');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Recherche impossible.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, wine]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || !wine) return null;

  const handleManualSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = queryText.trim();
    if (!cleaned) return;
    setLoading(true);
    setError('');
    setCandidates([]);
    const yearMatch = cleaned.match(/\b(19[5-9]\d|20[0-3]\d)\b/);
    const parsedYear = yearMatch ? Number(yearMatch[1]) : null;
    try {
      const list = await searchRealBottlePhotos(
        {
          nom: cleaned,
          producteur: '',
          millesime: parsedYear,
          appellation: '',
          region: '',
          couleur: wine.couleur,
        },
        12
      );
      setCandidates(list);
      if (list.length === 0) {
        setError('Aucun résultat pour cette recherche. Essayez sans le millésime.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Recherche impossible.');
    } finally {
      setLoading(false);
    }
  };

  const handlePick = async (cand: RealPhotoCandidate, idx: number) => {
    setSavingIdx(idx);
    setError('');
    try {
      const downloaded = await downloadRealBottlePhoto(cand.imageUrl, cand.thumbnailUrl);
      onSelectPhoto(downloaded.dataUrl, cand.domain || downloaded.domain);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de télécharger cette photo.');
    } finally {
      setSavingIdx(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-0 md:p-4 bg-black/80 backdrop-blur-[3px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Choisir la vraie photo de la bouteille"
        onClick={(e) => e.stopPropagation()}
        className="w-full h-full md:h-auto md:max-h-[88vh] md:max-w-3xl bg-cellar-surface md:border md:border-cellar-border md:rounded-2xl flex flex-col shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 md:px-6 py-4 border-b border-cellar-border-soft flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2 className="font-serif text-2xl font-medium text-cellar-text truncate">
              Choisir la vraie étiquette
            </h2>
            <p className="text-xs text-cellar-muted truncate mt-0.5">
              {[wine.nom, wine.millesime, wine.appellation].filter(Boolean).join(' · ')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-cellar-muted hover:text-cellar-text hover:bg-cellar-hover cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Search bar */}
        <form onSubmit={handleManualSearch} className="px-5 md:px-6 py-3.5 border-b border-cellar-border-soft flex gap-2 shrink-0">
          <div className="relative flex-1">
            <Search
              className="w-4 h-4 text-cellar-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="Ex : Château Rauzan-Ségla 2016"
              className="w-full min-h-[44px] rounded-full bg-cellar-input border border-cellar-border focus:border-cellar-gold focus:outline-none pl-10 pr-4 py-2 text-sm text-cellar-text placeholder:text-cellar-muted"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="min-h-[44px] px-5 rounded-full bg-[#c9a86c] hover:bg-[#d8b87d] disabled:opacity-50 text-[#17130d] text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            Rechercher
          </button>
        </form>

        {/* Results */}
        <div className="flex-1 overflow-y-auto p-5 md:p-6">
          {loading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-sm text-cellar-muted">
              <Loader2 className="w-6 h-6 text-cellar-gold animate-spin" aria-hidden="true" />
              <span>Recherche des vraies photos de bouteille et d’étiquette…</span>
            </div>
          ) : error && candidates.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <AlertCircle className="w-6 h-6 text-[#a32037] dark:text-[#f094a3] mx-auto" aria-hidden="true" />
              <p className="text-sm text-cellar-secondary">{error}</p>
            </div>
          ) : (
            <div className="space-y-3">
              {error && (
                <div className="px-3.5 py-2 rounded-xl bg-rose-50 dark:bg-[#2a1518] border border-rose-200 dark:border-[#702a36] text-xs text-[#a32037] dark:text-[#f094a3]">
                  {error}
                </div>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                {candidates.map((cand, idx) => {
                  const busy = savingIdx === idx;
                  return (
                    <button
                      key={`${cand.imageUrl || cand.thumbnailUrl}-${idx}`}
                      type="button"
                      disabled={savingIdx !== null}
                      onClick={() => handlePick(cand, idx)}
                      className="group relative rounded-xl border border-cellar-border hover:border-cellar-gold bg-cellar-elevated overflow-hidden text-left transition-all cursor-pointer disabled:opacity-60 flex flex-col"
                    >
                      <div className="aspect-[3/4] w-full bg-[#f6f3ee] relative overflow-hidden p-2 flex items-center justify-center">
                        <img
                          src={cand.thumbnailUrl || cand.imageUrl}
                          alt={cand.title || 'Photo de bouteille'}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-contain object-center"
                        />
                        {busy && (
                          <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                            <Loader2 className="w-6 h-6 text-[#dfb976] animate-spin" aria-hidden="true" />
                          </div>
                        )}
                        {!busy && (
                          <span className="absolute top-2 right-2 w-6 h-6 rounded-full bg-[#c9a86c] text-[#17130d] flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity shadow-md">
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          </span>
                        )}
                      </div>
                      <div className="p-2.5 space-y-1 flex-1 flex flex-col justify-between">
                        <p className="text-[11px] text-cellar-text line-clamp-2 leading-snug">
                          {cand.title || wine.nom}
                        </p>
                        <div className="flex items-center justify-between gap-1 text-[10px] text-cellar-muted">
                          <span className="truncate">{cand.domain || 'Web'}</span>
                          {cand.width > 0 && cand.height > 0 && (
                            <ExternalLink className="w-2.5 h-2.5 shrink-0 opacity-60" aria-hidden="true" />
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-cellar-muted text-center pt-1">
                La photo choisie est téléchargée et enregistrée localement sur votre appareil pour rester disponible hors ligne.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
