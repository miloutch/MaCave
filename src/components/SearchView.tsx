import { useState, useMemo } from 'react';
import { Search, MapPin, Minus, X, SlidersHorizontal } from 'lucide-react';
import type { CellarSlot, CellarZone, MaturityStatus, Wine, WineColor } from '../types/cellar';
import { getMaturityStatus, MATURITY_LABELS } from '../utils/plocParser';
import { WINE_COLORS, WINE_COLOR_TOKENS, formatEuro } from '../utils/wineTheme';
import { WineBottleThumb } from './WineBottleThumb';

interface SearchViewProps {
  wines: Wine[];
  slots: CellarSlot[];
  zones: CellarZone[];
  onSelectWine: (wine: Wine, firstSlot?: CellarSlot) => void;
  onLocateOnPlan: (wine: Wine) => void;
  onConsumeOne: (wine: Wine, slot?: CellarSlot) => void;
}

export function SearchView({
  wines,
  slots,
  zones,
  onSelectWine,
  onLocateOnPlan,
  onConsumeOne,
}: SearchViewProps) {
  const [query, setQuery] = useState('');
  const [colorFilter, setColorFilter] = useState<WineColor | ''>('');
  const [regionFilter, setRegionFilter] = useState('');
  const [zoneFilter, setZoneFilter] = useState('');
  const [maturityFilter, setMaturityFilter] = useState<MaturityStatus | ''>('');
  const [minYear, setMinYear] = useState('');
  const [maxYear, setMaxYear] = useState('');
  const [inStockOnly, setInStockOnly] = useState(true);
  const [showFilters, setShowFilters] = useState(false);

  const slotsByVin = useMemo(() => {
    const map = new Map<string, CellarSlot[]>();
    for (const s of slots) {
      const list = map.get(s.idVin) ?? [];
      list.push(s);
      map.set(s.idVin, list);
    }
    return map;
  }, [slots]);

  const regions = useMemo(() => {
    const set = new Set<string>();
    for (const w of wines) {
      if (w.region.trim()) set.add(w.region.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'fr'));
  }, [wines]);

  const filtered = useMemo(() => {
    const q = query
      .trim()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    const minY = minYear.trim() ? Number(minYear) : null;
    const maxY = maxYear.trim() ? Number(maxYear) : null;

    return wines
      .filter((w) => {
        if (inStockOnly && w.stock <= 0) return false;
        if (colorFilter && w.couleur !== colorFilter) return false;
        if (regionFilter && w.region.trim() !== regionFilter) return false;
        if (maturityFilter && getMaturityStatus(w.apogee) !== maturityFilter) return false;
        if (zoneFilter) {
          const wSlots = slotsByVin.get(w.idVin) ?? [];
          if (!wSlots.some((s) => s.zoneName === zoneFilter)) return false;
        }
        if (minY !== null && Number.isFinite(minY) && (w.millesime === null || w.millesime < minY)) {
          return false;
        }
        if (maxY !== null && Number.isFinite(maxY) && (w.millesime === null || w.millesime > maxY)) {
          return false;
        }
        if (q) {
          const haystack = [
            w.nom,
            w.producteur,
            w.appellation,
            w.region,
            w.cepages,
            w.tags,
            w.commentaires,
            w.cuvee,
            w.millesime ? String(w.millesime) : '',
          ]
            .join(' ')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  }, [wines, query, colorFilter, regionFilter, zoneFilter, maturityFilter, minYear, maxYear, inStockOnly, slotsByVin]);

  const totalMatchingBottles = useMemo(
    () => filtered.reduce((acc, w) => acc + w.stock, 0),
    [filtered]
  );

  const hasActiveFilters = Boolean(
    query || colorFilter || regionFilter || zoneFilter || maturityFilter || minYear || maxYear || !inStockOnly
  );

  const resetFilters = () => {
    setQuery('');
    setColorFilter('');
    setRegionFilter('');
    setZoneFilter('');
    setMaturityFilter('');
    setMinYear('');
    setMaxYear('');
    setInStockOnly(true);
  };

  const selectCls =
    'rounded-full bg-[#12100e] border border-white/[0.08] focus:border-[#c9a86c]/70 focus:outline-none px-4 py-2 text-xs text-[#f4efe8]';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-5 border-b border-white/[0.06]">
        <div>
          <h1 className="font-serif text-3xl md:text-[42px] font-medium text-[#f4efe8] tracking-tight leading-none">
            Inventaire
          </h1>
          <p className="text-sm text-[#8e8276] mt-2 tabular-nums">
            {filtered.length} {filtered.length > 1 ? 'références' : 'référence'} ·{' '}
            {totalMatchingBottles} {totalMatchingBottles > 1 ? 'bouteilles' : 'bouteille'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowFilters((s) => !s)}
          aria-expanded={showFilters}
          className="md:hidden min-h-[40px] px-4 rounded-full border border-white/[0.08] bg-[#12100e] text-xs font-medium text-[#f4efe8] inline-flex items-center justify-center gap-2 self-start cursor-pointer"
        >
          <SlidersHorizontal className="w-3.5 h-3.5 text-[#c9a86c]" aria-hidden="true" />
          <span>Filtres</span>
        </button>
      </div>

      {/* Search bar + color segmented row */}
      <div className="space-y-3.5">
        <div className="relative">
          <Search
            className="w-4 h-4 text-[#8e8276] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rechercher un vin, producteur, appellation, région, cépage, tag…"
            aria-label="Rechercher dans la cave"
            className="w-full min-h-[46px] pl-11 pr-10 rounded-full bg-[#12100e] border border-white/[0.08] focus:border-[#c9a86c]/70 focus:outline-none text-sm text-[#f4efe8] placeholder:text-[#7a6f64] transition-colors"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Effacer la recherche"
              className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[#8e8276] hover:text-[#f4efe8] cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Interactive color filter buttons */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setColorFilter('')}
            className={`min-h-[34px] px-3.5 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap border ${
              colorFilter === ''
                ? 'bg-white/[0.08] text-[#f4efe8] border-[#c9a86c]/55'
                : 'bg-[#12100e] text-[#a89c8f] border-white/[0.07] hover:text-[#f4efe8]'
            }`}
          >
            Toutes couleurs
          </button>
          {WINE_COLORS.map((c) => {
            const tok = WINE_COLOR_TOKENS[c];
            const active = colorFilter === c;
            return (
              <button
                key={c}
                type="button"
                onClick={() => setColorFilter(active ? '' : c)}
                className={`min-h-[34px] px-3.5 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap border inline-flex items-center gap-1.5 ${
                  active
                    ? 'bg-white/[0.08] text-[#f4efe8] border-[#c9a86c]/55'
                    : 'bg-[#12100e] text-[#a89c8f] border-white/[0.07] hover:text-[#f4efe8]'
                }`}
              >
                <span aria-hidden="true" className={`w-2.5 h-2.5 rounded-full ${tok.swatchBg}`} />
                {c}
              </button>
            );
          })}
        </div>

        {/* Secondary filter controls */}
        <div
          className={`${showFilters ? 'grid' : 'hidden md:grid'} grid-cols-2 md:grid-cols-6 gap-2.5 pt-1`}
        >
          <select
            aria-label="Filtrer par région"
            value={regionFilter}
            onChange={(e) => setRegionFilter(e.target.value)}
            className={selectCls}
          >
            <option value="">Toutes régions</option>
            {regions.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>

          <select
            aria-label="Filtrer par statut de garde"
            value={maturityFilter}
            onChange={(e) => setMaturityFilter(e.target.value as MaturityStatus | '')}
            className={selectCls}
          >
            <option value="">Tout statut</option>
            <option value="to_drink">À boire</option>
            <option value="peak">À point / Apogée</option>
            <option value="wait">À garder</option>
            <option value="past">Passé</option>
          </select>

          <select
            aria-label="Filtrer par casier"
            value={zoneFilter}
            onChange={(e) => setZoneFilter(e.target.value)}
            className={selectCls}
          >
            <option value="">Tous casiers</option>
            {zones.map((z) => (
              <option key={z.id} value={z.nom}>{z.nom}</option>
            ))}
          </select>

          <input
            type="number"
            aria-label="Millésime minimum"
            placeholder="Année min"
            value={minYear}
            onChange={(e) => setMinYear(e.target.value)}
            className={`${selectCls} font-mono tabular-nums`}
          />

          <input
            type="number"
            aria-label="Millésime maximum"
            placeholder="Année max"
            value={maxYear}
            onChange={(e) => setMaxYear(e.target.value)}
            className={`${selectCls} font-mono tabular-nums`}
          />

          <label className="flex items-center gap-2 px-2 text-xs text-[#bdb2a5] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={inStockOnly}
              onChange={(e) => setInStockOnly(e.target.checked)}
              className="accent-[#c9a86c] w-4 h-4 rounded"
            />
            <span className="whitespace-nowrap">En stock uniquement</span>
          </label>
        </div>

        {hasActiveFilters && (
          <div>
            <button
              type="button"
              onClick={resetFilters}
              className="text-xs text-[#c9a86c] hover:underline cursor-pointer"
            >
              Réinitialiser les filtres
            </button>
          </div>
        )}
      </div>

      {/* Results list */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.06] bg-[#12100e] p-12 text-center space-y-2">
          <p className="font-serif text-2xl text-[#f4efe8]">Aucun vin trouvé</p>
          <p className="text-sm text-[#8e8276]">
            Essayez d’élargir votre recherche ou de désactiver certains filtres.
          </p>
        </div>
      ) : (
        <>
          {/* Desktop dense table */}
          <div className="hidden md:block rounded-2xl border border-white/[0.06] bg-[#12100e] overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.06] text-xs text-[#8e8276]">
                  <th className="py-3.5 px-4 font-medium">Vin / Producteur</th>
                  <th className="py-3.5 px-3 font-medium">Couleur</th>
                  <th className="py-3.5 px-3 font-medium">Mill.</th>
                  <th className="py-3.5 px-3 font-medium">Région · Appellation</th>
                  <th className="py-3.5 px-3 font-medium">Apogée</th>
                  <th className="py-3.5 px-3 font-medium text-right">Stock</th>
                  <th className="py-3.5 px-3 font-medium text-right">Est.</th>
                  <th className="py-3.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-sm">
                {filtered.map((w) => {
                  const tok = WINE_COLOR_TOKENS[w.couleur];
                  const mat = getMaturityStatus(w.apogee);
                  const wSlots = slotsByVin.get(w.idVin) ?? [];
                  return (
                    <tr
                      key={w.idVin}
                      className="hover:bg-white/[0.025] transition-colors"
                    >
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => onSelectWine(w, wSlots[0])}
                          className="flex items-center gap-3 text-left group cursor-pointer"
                        >
                          <WineBottleThumb wine={w} size="xs" />
                          <div className="min-w-0">
                            <div className="font-medium text-[#f4efe8] group-hover:text-[#d9bd86] transition-colors">
                              {w.nom}
                            </div>
                            <div className="text-xs text-[#8e8276] mt-0.5 truncate">
                              {w.producteur || 'Producteur non renseigné'}
                            </div>
                          </div>
                        </button>
                      </td>
                      <td className="py-3 px-3 text-xs whitespace-nowrap">
                        <span className={tok.textAccent}>{w.couleur}</span>
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-xs text-[#f4efe8] whitespace-nowrap">
                        {w.millesime ?? 'NM'}
                      </td>
                      <td className="py-3 px-3 text-xs text-[#bdb2a5]">
                        {[w.region, w.appellation].filter(Boolean).join(' · ') || '—'}
                      </td>
                      <td className="py-3 px-3 text-xs whitespace-nowrap">
                        {mat === 'to_drink' ? (
                          <span className="text-[#f0b467]">◆ {w.apogee || 'À boire'}</span>
                        ) : mat === 'peak' ? (
                          <span className="text-[#d9bd86]">◇ {w.apogee || 'À point'}</span>
                        ) : (
                          <span className="text-[#8e8276] font-mono tabular-nums">
                            {w.apogee || MATURITY_LABELS[mat]}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-xs text-[#f4efe8]">
                        {w.stock}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-xs text-[#bdb2a5]">
                        {w.estimation !== null ? formatEuro(w.estimation) : '—'}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-1.5">
                          {wSlots.length > 0 && (
                            <button
                              type="button"
                              onClick={() => onLocateOnPlan(w)}
                              aria-label={`Voir ${w.nom} sur le plan`}
                              className="min-h-[32px] px-3 rounded-full border border-white/[0.08] bg-white/[0.03] hover:border-[#c9a86c]/55 text-xs text-[#e0c38e] inline-flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer"
                            >
                              <MapPin className="w-3 h-3" aria-hidden="true" />
                              <span>Voir sur le plan</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={w.stock <= 0}
                            onClick={() => onConsumeOne(w, wSlots[0])}
                            aria-label={`Sortir 1 bouteille de ${w.nom}`}
                            title="Sortir 1 bouteille (-1)"
                            className="min-h-[32px] min-w-[32px] rounded-full border border-[#7c2434]/50 bg-[#241317] hover:bg-[#381d23] disabled:opacity-35 text-[#f0a8b5] inline-flex items-center justify-center transition-colors cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile touch cards */}
          <div className="md:hidden divide-y divide-white/[0.05] rounded-2xl border border-white/[0.06] bg-[#12100e] overflow-hidden">
            {filtered.map((w) => {
              const tok = WINE_COLOR_TOKENS[w.couleur];
              const mat = getMaturityStatus(w.apogee);
              const wSlots = slotsByVin.get(w.idVin) ?? [];
              return (
                <div key={w.idVin} className="p-4 space-y-3">
                  <button
                    type="button"
                    onClick={() => onSelectWine(w, wSlots[0])}
                    className="w-full flex items-start gap-3 text-left cursor-pointer"
                  >
                    <WineBottleThumb wine={w} size="sm" />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <div className="font-medium text-[#f4efe8] text-sm leading-snug">
                          {w.nom}
                        </div>
                        <span className="font-mono tabular-nums text-xs text-[#d9bd86] shrink-0">
                          {w.millesime ?? 'NM'}
                        </span>
                      </div>
                      <div className="text-xs text-[#bdb2a5] mt-1">
                        <span className={tok.textAccent}>{w.couleur}</span>
                        {' · '}
                        {w.appellation || w.region || w.producteur || 'Cave'}
                        {' · '}
                        <span className="font-mono tabular-nums">{w.stock} bt</span>
                      </div>
                      {mat !== 'unknown' && (
                        <div className="text-[11px] mt-1 text-[#c9a86c]">
                          {mat === 'to_drink' ? '◆ À boire' : mat === 'peak' ? '◇ À point' : MATURITY_LABELS[mat]}
                          {w.apogee ? ` · ${w.apogee}` : ''}
                        </div>
                      )}
                    </div>
                  </button>
                  <div className="flex items-center gap-2 pl-[60px]">
                    {wSlots.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onLocateOnPlan(w)}
                        className="min-h-[36px] px-3.5 rounded-full border border-white/[0.08] bg-white/[0.03] text-xs text-[#e0c38e] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                        Voir sur le plan
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={w.stock <= 0}
                      onClick={() => onConsumeOne(w, wSlots[0])}
                      className="min-h-[36px] px-3.5 rounded-full border border-[#7c2434]/50 bg-[#241317] disabled:opacity-35 text-xs text-[#f0a8b5] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                      Sortir (-1)
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
