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
      <section className="relative rounded-2xl overflow-hidden border border-white/[0.06] min-h-[190px] md:min-h-[220px] flex items-end bg-[#12100e]">
        <img
          src={HERO_IMG}
          alt="Verre de vin dans une cave sombre éclairée à la bougie"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover object-center opacity-70"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#0b0a09]/95 via-[#0b0a09]/75 to-[#0b0a09]/30"
        />
        <div className="relative z-10 p-6 md:p-8 max-w-2xl space-y-2">
          <h1 className="font-serif text-3xl md:text-[42px] font-medium text-[#f4efe8] tracking-tight text-balance leading-tight">
            Sommelier de votre cave
          </h1>
          <p className="text-sm text-[#d4cabd] leading-relaxed">
            Accords mets-vins calculés exclusivement à partir de votre stock réel disponible.
            Actuellement <span className="font-mono tabular-nums text-[#d9bd86]">{compactStock.length}</span>{' '}
            {compactStock.length > 1 ? 'références éligibles' : 'référence éligible'} selon le périmètre choisi.
          </p>
        </div>
      </section>

      {/* Form */}
      <form onSubmit={handleAsk} className="rounded-2xl border border-white/[0.06] bg-[#12100e] p-5 md:p-7 space-y-6">
        <div>
          <label htmlFor="sommelier-dish" className="block text-sm font-medium text-[#f4efe8] mb-2.5">
            Quel plat ou menu préparez-vous ?
          </label>
          <textarea
            id="sommelier-dish"
            rows={3}
            value={dishText}
            onChange={(e) => setDishText(e.target.value)}
            placeholder="Ex : Carré d’agneau en croûte d’herbes, gratin dauphinois et jus court au thym…"
            className="w-full rounded-xl bg-[#0b0a09] border border-white/[0.08] focus:border-[#c9a86c]/70 focus:outline-none p-3.5 text-sm text-[#f4efe8] placeholder:text-[#8e8276] transition-colors"
          />
          <div className="flex flex-wrap gap-2 mt-3">
            {EXAMPLE_DISHES.map((ex) => (
              <button
                key={ex.label}
                type="button"
                onClick={() => setDishText(ex.prompt)}
                className="text-[11px] text-[#bdb2a5] hover:text-[#f4efe8] px-3 py-1.5 rounded-full bg-white/[0.03] border border-white/[0.07] hover:border-[#c9a86c]/40 transition-colors cursor-pointer"
              >
                {ex.label}
              </button>
            ))}
          </div>
        </div>

        {/* Options grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-4 border-t border-white/[0.06]">
          <div className="space-y-2">
            <span className="block text-xs text-[#9a8d80]">Périmètre de stock</span>
            <div className="grid grid-cols-2 gap-1 p-1 rounded-full bg-[#0b0a09] border border-white/[0.06]">
              <button
                type="button"
                onClick={() => setMode('ready')}
                className={`min-h-[40px] px-3 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                  mode === 'ready'
                    ? 'bg-white/[0.08] text-[#f4efe8]'
                    : 'text-[#9a8d80] hover:text-[#f4efe8]'
                }`}
              >
                Prêt à boire
              </button>
              <button
                type="button"
                onClick={() => setMode('all')}
                className={`min-h-[40px] px-3 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                  mode === 'all'
                    ? 'bg-white/[0.08] text-[#f4efe8]'
                    : 'text-[#9a8d80] hover:text-[#f4efe8]'
                }`}
              >
                Tout le stock
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <span className="block text-xs text-[#9a8d80]">Occasion</span>
            <div className="grid grid-cols-3 gap-1 p-1 rounded-full bg-[#0b0a09] border border-white/[0.06]">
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
                      ? 'bg-white/[0.08] text-[#f4efe8]'
                      : 'text-[#9a8d80] hover:text-[#f4efe8]'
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
              className="min-h-[42px] px-4 rounded-full border border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.06] text-xs font-medium text-[#f4efe8] inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Camera className="w-4 h-4 text-[#c9a86c]" aria-hidden="true" />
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
              <div className="flex items-center gap-2 text-xs text-[#bdb2a5]">
                <img
                  src={imageDataUrl}
                  alt="Aperçu du menu"
                  className="w-10 h-10 rounded-lg object-cover border border-white/[0.1]"
                />
                <button
                  type="button"
                  onClick={() => setImageDataUrl('')}
                  className="text-[#c77d88] hover:underline cursor-pointer"
                >
                  Retirer
                </button>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={loading || compactStock.length === 0}
            className="min-h-[44px] px-6 rounded-full bg-[#7c2434] hover:bg-[#932c3f] disabled:opacity-45 disabled:cursor-not-allowed text-sm font-medium text-[#f4efe8] inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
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
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-[#e6c79c] bg-[#211a12] border border-[#c9a86c]/35 rounded-xl p-3.5"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#c9a86c]" aria-hidden="true" />
              <span>
                Aucune bouteille en stock n’a encore d’apogée « À boire » ou « À point ».
              </span>
            </div>
            <button
              type="button"
              onClick={() => setMode('all')}
              className="min-h-[40px] px-4 rounded-full bg-[#c9a86c] hover:bg-[#d8b87d] text-xs font-semibold text-[#14110e] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Chercher dans tout le stock
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 text-sm text-[#f29aa7] bg-[#2a1518] border border-[#702a36] rounded-lg p-3.5"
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
            <h2 className="font-serif text-2xl font-semibold text-[#f4efe8]">
              Sélection du Sommelier
            </h2>
            {result.dish_summary && (
              <p className="text-sm text-[#bdb2a5]">{result.dish_summary}</p>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {result.pairings.map((p, idx) => {
              const wine = winesById.get(p.idVin);
              const tok = WINE_COLOR_TOKENS[wine?.couleur ?? 'Rouge'];
              return (
                <article
                  key={`${p.idVin}-${idx}`}
                  className="rounded-2xl border border-white/[0.06] bg-[#12100e] p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-[#d9bd86]">{p.match_level}</span>
                      <span className={tok.textAccent}>
                        {wine?.couleur ?? ''} {p.millesime ? `· ${p.millesime}` : ''}
                      </span>
                    </div>

                    <div className="flex items-start gap-3.5">
                      {wine && <WineBottleThumb wine={wine} size="md" />}
                      <div className="min-w-0 pt-0.5">
                        <h3 className="font-serif text-xl font-medium text-[#f4efe8] leading-snug">
                          {wine?.nom ?? p.nom}
                        </h3>
                        {wine && (
                          <p className="text-xs text-[#8e8276] mt-1 leading-relaxed">
                            {[wine.producteur, wine.appellation].filter(Boolean).join(' · ')}
                          </p>
                        )}
                      </div>
                    </div>

                    <p className="text-sm text-[#dfd7cc] leading-relaxed">{p.reason}</p>

                    <div className="pt-3 border-t border-white/[0.06] space-y-1.5 text-xs text-[#bdb2a5]">
                      <div className="flex items-center gap-2">
                        <Thermometer className="w-3.5 h-3.5 text-[#c9a86c] shrink-0" aria-hidden="true" />
                        <span>Service : {p.serving_temp}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Clock className="w-3.5 h-3.5 text-[#c9a86c] shrink-0" aria-hidden="true" />
                        <span>Carafage : {p.decanting_advice}</span>
                      </div>
                      {p.tip && <p className="text-[#9e9183] italic pt-1">{p.tip}</p>}
                    </div>
                  </div>

                  {wine && (
                    <div className="flex items-center gap-2 pt-3 border-t border-white/[0.06]">
                      <button
                        type="button"
                        onClick={() => onLocateWine(wine)}
                        className="flex-1 min-h-[40px] px-3 rounded-full border border-white/[0.08] bg-white/[0.03] hover:border-[#c9a86c]/50 text-xs text-[#e0c38e] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Voir dans la cave</span>
                      </button>
                      <button
                        type="button"
                        disabled={wine.stock <= 0}
                        onClick={() => onConsumeWine(wine)}
                        className="min-h-[40px] px-3.5 rounded-full bg-[#7c2434] hover:bg-[#932c3f] disabled:opacity-40 text-xs font-medium text-[#f4efe8] inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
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
            <p className="text-xs text-[#a39688] italic">{result.general_note}</p>
          )}
        </section>
      )}
    </div>
  );
}
