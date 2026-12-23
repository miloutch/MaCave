import { useState, useRef, useMemo } from 'react';
import {
  Camera,
  Sparkles,
  Loader2,
  MapPin,
  Minus,
  AlertCircle,
  Thermometer,
  Clock,
} from 'lucide-react';
import type { CellarData, SommelierResult, Wine } from '../types/cellar';
import { buildCompactStockForSommelier } from '../utils/stats';
import { askSommelierWithGemini, readImageAsDataUrl } from '../utils/geminiClient';
import { WINE_COLOR_TOKENS } from '../utils/wineTheme';
import { WineBottleThumb } from './WineBottleThumb';

const HERO_IMG = '/src/assets/images/sommelier_hero_1797782900238.jpg';

interface SommelierViewProps {
  cellar: CellarData;
  winesById: Map<string, Wine>;
  onLocateWine: (wine: Wine) => void;
  onConsumeWine: (wine: Wine) => void;
}

const EXAMPLE_DISHES = [
  {
    label: 'Côte de bœuf grillée',
    prompt: 'Côte de bœuf grillée, beurre maître d’hôtel et pommes grenaille',
  },
  {
    label: 'Bar de ligne rôti',
    prompt: 'Bar de ligne rôti, fenouil confit et sauce beurre blanc',
  },
  {
    label: 'Magret de canard aux figues',
    prompt: 'Magret de canard aux figues rôties',
  },
  {
    label: 'Plateau de fromages affinés',
    prompt: 'Plateau de fromages affinés (Comté 24 mois, Roquefort, Chèvre sec)',
  },
];

export function SommelierView({
  cellar,
  winesById,
  onLocateWine,
  onConsumeWine,
}: SommelierViewProps) {
  const [dishText, setDishText] = useState('');
  const [imageDataUrl, setImageDataUrl] = useState('');
  const [mode, setMode] = useState<'ready' | 'all'>('ready');
  const [occasion, setOccasion] = useState<'daily' | 'family' | 'grand'>('family');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<SommelierResult | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const compactStock = useMemo(
    () => buildCompactStockForSommelier(cellar, mode),
    [cellar, mode]
  );

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = await readImageAsDataUrl(file);
      setImageDataUrl(url);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lecture photo.');
    }
  };

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dishText.trim() && !imageDataUrl) {
      setError('Décrivez un plat ou importez une photo du menu.');
      return;
    }
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const res = await askSommelierWithGemini({
        dishText: dishText.trim(),
        imageDataUrl: imageDataUrl || undefined,
        mode,
        occasion,
        inventory: compactStock,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur du Sommelier.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Atmospheric cellar banner */}
      <section className="relative rounded-2xl overflow-hidden border border-cellar-border min-h-[190px] md:min-h-[220px] flex items-end bg-[#0d0f12] shadow-sm">
        <img
          src={HERO_IMG}
          alt="Verre de vin dans une cave sombre éclairée à la bougie"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover object-center opacity-70"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#0d0f12]/92 via-[#0d0f12]/72 to-[#0d0f12]/30"
        />
        <div className="relative z-10 p-6 md:p-8 max-w-2xl space-y-2">
          <h1 className="font-serif text-3xl md:text-[42px] font-medium text-[#f5f6f8] tracking-tight text-balance leading-tight">
            Sommelier de votre cave
          </h1>
          <p className="text-sm text-[#d8dce3] leading-relaxed">
            Accords mets-vins calculés exclusivement à partir de votre stock réel disponible.
            Actuellement <span className="font-mono tabular-nums text-[#dfb976]">{compactStock.length}</span>{' '}
            {compactStock.length > 1 ? 'références éligibles' : 'référence éligible'} selon le périmètre choisi.
          </p>
        </div>
      </section>

      {/* Form */}
      <form onSubmit={handleAsk} className="rounded-2xl border border-cellar-border bg-cellar-surface p-5 md:p-7 space-y-6 shadow-xs">
        <div>
          <label htmlFor="sommelier-dish" className="block text-sm font-medium text-cellar-text mb-2.5">
            Quel plat ou menu préparez-vous ?
          </label>
          <textarea
            id="sommelier-dish"
            rows={3}
            value={dishText}
            onChange={(e) => setDishText(e.target.value)}
            placeholder="Ex : Carré d’agneau en croûte d’herbes, gratin dauphinois et jus court au thym…"
            className="w-full rounded-xl bg-cellar-input border border-cellar-border focus:border-cellar-gold/70 focus:outline-none p-3.5 text-sm text-cellar-text placeholder:text-cellar-muted transition-colors"
          />
          <div className="flex flex-wrap gap-2 mt-3">
            {EXAMPLE_DISHES.map((ex) => (
              <button
                key={ex.label}
                type="button"
                onClick={() => setDishText(ex.prompt)}
                className="text-[11px] text-cellar-secondary hover:text-cellar-text px-3 py-1.5 rounded-full bg-cellar-elevated/70 border border-cellar-border hover:border-cellar-gold/45 transition-colors cursor-pointer"
              >
                {ex.label}
              </button>
            ))}
          </div>
        </div>

        {/* Options grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-4 border-t border-cellar-border-soft">
          <div className="space-y-2">
            <span className="block text-xs text-cellar-muted">Périmètre de stock</span>
            <div className="grid grid-cols-2 gap-1 p-1 rounded-full bg-cellar-elevated border border-cellar-border">
              <button
                type="button"
                onClick={() => setMode('ready')}
                className={`min-h-[40px] px-3 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                  mode === 'ready'
                    ? 'bg-cellar-surface text-cellar-text shadow-xs'
                    : 'text-cellar-muted hover:text-cellar-text'
                }`}
              >
                Prêt à boire
              </button>
              <button
                type="button"
                onClick={() => setMode('all')}
                className={`min-h-[40px] px-3 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                  mode === 'all'
                    ? 'bg-cellar-surface text-cellar-text shadow-xs'
                    : 'text-cellar-muted hover:text-cellar-text'
                }`}
              >
                Tout le stock
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <span className="block text-xs text-cellar-muted">Occasion</span>
            <div className="grid grid-cols-3 gap-1 p-1 rounded-full bg-cellar-elevated border border-cellar-border">
              {[
                { id: 'daily', label: 'Quotidien' },
                { id: 'family', label: 'Famille' },
                { id: 'grand', label: 'Grande occasion' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setOccasion(opt.id as 'daily' | 'family' | 'grand')}
                  className={`min-h-[40px] px-2 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap truncate ${
                    occasion === opt.id
                      ? 'bg-cellar-surface text-cellar-text shadow-xs'
                      : 'text-cellar-muted hover:text-cellar-text'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Photo menu upload + submit */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="min-h-[42px] px-4 rounded-full border border-cellar-border bg-cellar-elevated/60 hover:bg-cellar-hover text-xs font-medium text-cellar-text inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Camera className="w-4 h-4 text-cellar-gold" aria-hidden="true" />
              <span>{imageDataUrl ? 'Changer photo du menu' : 'Photo de menu'}</span>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleImagePick}
              className="hidden"
            />
            {imageDataUrl && (
              <div className="flex items-center gap-2 text-xs text-cellar-secondary">
                <img
                  src={imageDataUrl}
                  alt="Aperçu du menu"
                  className="w-10 h-10 rounded-lg object-cover border border-cellar-border"
                />
                <button
                  type="button"
                  onClick={() => setImageDataUrl('')}
                  className="text-[#a32037] dark:text-[#f094a3] hover:underline cursor-pointer"
                >
                  Retirer
                </button>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={loading || compactStock.length === 0}
            className="min-h-[44px] px-6 rounded-full bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover disabled:opacity-45 disabled:cursor-not-allowed text-sm font-medium text-[#fffaf5] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap shadow-xs"
          >
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{loading ? 'Recherche des accords…' : 'Proposer un accord'}</span>
          </button>
        </div>

        {mode === 'ready' && compactStock.length === 0 && (
          <div
            role="status"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-[#755419] dark:text-[#e6c79c] bg-amber-50 dark:bg-[#211a12] border border-amber-300 dark:border-[#c9a86c]/35 rounded-xl p-3.5"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-cellar-gold" aria-hidden="true" />
              <span>
                Aucune bouteille en stock n’a encore d’apogée « À boire » ou « À point ».
              </span>
            </div>
            <button
              type="button"
              onClick={() => setMode('all')}
              className="min-h-[40px] px-4 rounded-full bg-[#c9a86c] hover:bg-[#d8b87d] text-xs font-semibold text-[#17130d] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Chercher dans tout le stock
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 text-sm text-[#8b2635] dark:text-[#f29aa7] bg-rose-50 dark:bg-[#2a1518] border border-rose-200 dark:border-[#702a36] rounded-lg p-3.5"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
      </form>

      {/* Recommendations output */}
      {result && (
        <section className="space-y-5">
          <div className="space-y-1">
            <h2 className="font-serif text-2xl font-semibold text-cellar-text">
              Sélection du Sommelier
            </h2>
            {result.dish_summary && (
              <p className="text-sm text-cellar-secondary">{result.dish_summary}</p>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {result.pairings.map((p, idx) => {
              const wine = winesById.get(p.idVin);
              const tok = WINE_COLOR_TOKENS[wine?.couleur ?? 'Rouge'];
              return (
                <article
                  key={`${p.idVin}-${idx}`}
                  className="rounded-2xl border border-cellar-border bg-cellar-surface p-5 flex flex-col justify-between gap-4 shadow-xs"
                >
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-cellar-gold">{p.match_level}</span>
                      <span className={tok.textAccent}>
                        {wine?.couleur ?? ''} {p.millesime ? `· ${p.millesime}` : ''}
                      </span>
                    </div>

                    <div className="flex items-start gap-3.5">
                      {wine && <WineBottleThumb wine={wine} size="md" />}
                      <div className="min-w-0 pt-0.5">
                        <h3 className="font-serif text-xl font-medium text-cellar-text leading-snug">
                          {wine?.nom ?? p.nom}
                        </h3>
                        {wine && (
                          <p className="text-xs text-cellar-muted mt-1 leading-relaxed">
                            {[wine.producteur, wine.appellation].filter(Boolean).join(' · ')}
                          </p>
                        )}
                      </div>
                    </div>

                    <p className="text-sm text-cellar-secondary leading-relaxed">{p.reason}</p>

                    <div className="pt-3 border-t border-cellar-border-soft space-y-1.5 text-xs text-cellar-secondary">
                      <div className="flex items-center gap-2">
                        <Thermometer className="w-3.5 h-3.5 text-cellar-gold shrink-0" aria-hidden="true" />
                        <span>Service : {p.serving_temp}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Clock className="w-3.5 h-3.5 text-cellar-gold shrink-0" aria-hidden="true" />
                        <span>Carafage : {p.decanting_advice}</span>
                      </div>
                      {p.tip && <p className="text-cellar-muted italic pt-1">{p.tip}</p>}
                    </div>
                  </div>

                  {wine && (
                    <div className="flex items-center gap-2 pt-3 border-t border-cellar-border-soft">
                      <button
                        type="button"
                        onClick={() => onLocateWine(wine)}
                        className="flex-1 min-h-[40px] px-3 rounded-full border border-cellar-border bg-cellar-elevated/55 hover:border-cellar-gold/55 text-xs text-cellar-gold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Voir dans la cave</span>
                      </button>
                      <button
                        type="button"
                        disabled={wine.stock <= 0}
                        onClick={() => onConsumeWine(wine)}
                        className="min-h-[40px] px-3.5 rounded-full bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover disabled:opacity-40 text-xs font-medium text-[#fffaf5] inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Sortir (-1)</span>
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          {result.general_note && (
            <p className="text-xs text-cellar-muted italic">{result.general_note}</p>
          )}
        </section>
      )}
    </div>
  );
}
