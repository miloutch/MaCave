import { useMemo } from 'react';
import type { CellarData } from '../types/cellar';
import { computeCellarStats } from '../utils/stats';
import { formatEuro, formatShortDate, WINE_COLOR_TOKENS } from '../utils/wineTheme';

interface StatsViewProps {
  cellar: CellarData;
}

export function StatsView({ cellar }: StatsViewProps) {
  const currentYear = new Date().getFullYear();
  const stats = useMemo(() => computeCellarStats(cellar, currentYear), [cellar, currentYear]);

  const maxRegion = Math.max(1, ...stats.byRegion.map((r) => r.bottles));
  const maxVintage = Math.max(1, ...stats.byVintage.map((v) => v.bottles));
  const maxMaturity = Math.max(1, ...stats.byMaturity.map((m) => m.bottles));

  // Build SVG donut slices for wine color distribution
  const donutRadius = 56;
  const donutCircumference = 2 * Math.PI * donutRadius;
  let cumulative = 0;
  const donutSlices = stats.byColor.map((item) => {
    const ratio = stats.totalBottles > 0 ? item.bottles / stats.totalBottles : 0;
    const strokeDasharray = `${ratio * donutCircumference} ${donutCircumference}`;
    const strokeDashoffset = -cumulative * donutCircumference;
    cumulative += ratio;
    return {
      ...item,
      ratio,
      strokeDasharray,
      strokeDashoffset,
      fill: WINE_COLOR_TOKENS[item.color].barFill,
    };
  });

  const maturityColors: Record<string, string> = {
    to_drink: '#e8a24f',
    peak: '#c8a56a',
    wait: '#6e655c',
    past: '#8a3242',
    unknown: '#423c37',
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="pb-5 border-b border-white/[0.06]">
        <h1 className="font-serif text-3xl md:text-[42px] font-medium text-[#f4efe8] tracking-tight leading-none">
          Statistiques
        </h1>
        <p className="text-sm text-[#8e8276] mt-2">
          Vue d’ensemble de votre stock actif, valorisation et équilibre de garde.
        </p>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            label: 'Bouteilles en stock',
            value: String(stats.totalBottles),
            sub: stats.unplacedCount > 0 ? `${stats.unplacedCount} à placer` : 'Toutes placées',
          },
          {
            label: 'Références actives',
            value: String(stats.activeReferences),
            sub: `${cellar.zones.length} ${cellar.zones.length > 1 ? 'casiers' : 'casier'}`,
          },
          {
            label: 'Valeur estimée',
            value: formatEuro(stats.totalEstimatedValue),
            sub: 'Basée sur Estimation',
          },
          {
            label: `À boire en ${currentYear}`,
            value: String(stats.drinkThisYearCount),
            sub: `${stats.atPeakCount} à apogée`,
          },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-2xl border border-white/[0.06] bg-[#12100e] p-6 space-y-2"
          >
            <div className="text-xs text-[#8e8276]">{kpi.label}</div>
            <div className="font-serif text-3xl md:text-4xl font-medium text-[#f4efe8] lining-nums tabular-nums leading-none">
              {kpi.value}
            </div>
            <div className="text-xs text-[#c9a86c] pt-1">{kpi.sub}</div>
          </div>
        ))}
      </div>

      {/* Charts 2x2 grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 1. By color (Donut SVG) */}
        <section className="rounded-2xl border border-white/[0.06] bg-[#12100e] p-6 space-y-5">
          <h2 className="font-serif text-2xl font-medium text-[#f4efe8]">
            Répartition par couleur
          </h2>
          {stats.totalBottles === 0 ? (
            <p className="text-sm text-[#8a7e72]">Aucune bouteille en stock.</p>
          ) : (
            <div className="flex flex-col sm:flex-row items-center gap-6">
              <div className="relative w-36 h-36 shrink-0">
                <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90" aria-label="Graphique répartition par couleur">
                  <circle cx="70" cy="70" r={donutRadius} fill="none" stroke="#241f1c" strokeWidth="18" />
                  {donutSlices.map((slice) => (
                    <circle
                      key={slice.color}
                      cx="70"
                      cy="70"
                      r={donutRadius}
                      fill="none"
                      stroke={slice.fill}
                      strokeWidth="18"
                      strokeDasharray={slice.strokeDasharray}
                      strokeDashoffset={slice.strokeDashoffset}
                    />
                  ))}
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="font-mono text-xl font-medium text-[#f4efe8] tabular-nums">
                    {stats.totalBottles}
                  </span>
                  <span className="text-[10px] text-[#8a7e72]">bouteilles</span>
                </div>
              </div>

              <div className="flex-1 w-full space-y-2.5 text-sm">
                {donutSlices.map((item) => (
                  <div key={item.color} className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        aria-hidden="true"
                        className="w-3 h-3 rounded-sm shrink-0"
                        style={{ backgroundColor: item.fill }}
                      />
                      <span className="text-[#f4efe8] truncate">{item.color}</span>
                    </div>
                    <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums text-xs">
                      <span className="text-[#f4efe8]">{item.bottles} bt</span>
                      <span className="text-[#8a7e72] w-10 text-right">
                        {Math.round(item.ratio * 100)}%
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* 2. By maturity / apogée window */}
        <section className="rounded-2xl border border-white/[0.06] bg-[#12100e] p-6 space-y-5">
          <h2 className="font-serif text-2xl font-medium text-[#f4efe8]">
            Fenêtre d’apogée
          </h2>
          <div className="space-y-3.5">
            {stats.byMaturity.map((m) => (
              <div key={m.status} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#f4efe8]">{m.label}</span>
                  <span className="font-mono tabular-nums text-[#bdb2a5]">{m.bottles} bt</span>
                </div>
                <div className="h-2.5 rounded-full bg-[#241f1c] overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${Math.max(m.bottles > 0 ? 4 : 0, (m.bottles / maxMaturity) * 100)}%`,
                      backgroundColor: maturityColors[m.status] ?? '#6e655c',
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* 3. By region */}
        <section className="rounded-2xl border border-white/[0.06] bg-[#12100e] p-6 space-y-5">
          <h2 className="font-serif text-2xl font-medium text-[#f4efe8]">
            Par région
          </h2>
          {stats.byRegion.length === 0 ? (
            <p className="text-sm text-[#8a7e72]">Aucune donnée région.</p>
          ) : (
            <div className="space-y-3">
              {stats.byRegion.map((r) => (
                <div key={r.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#f4efe8]">{r.label}</span>
                    <span className="font-mono tabular-nums text-[#bdb2a5]">{r.bottles} bt</span>
                  </div>
                  <div className="h-2 rounded-full bg-[#241f1c] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#7d2233]"
                      style={{ width: `${(r.bottles / maxRegion) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 4. By vintage */}
        <section className="rounded-2xl border border-white/[0.06] bg-[#12100e] p-6 space-y-5">
          <h2 className="font-serif text-2xl font-medium text-[#f4efe8]">
            Par millésime
          </h2>
          {stats.byVintage.length === 0 ? (
            <p className="text-sm text-[#8a7e72]">Aucun millésime enregistré.</p>
          ) : (
            <div className="flex items-end gap-2 h-44 pt-4 overflow-x-auto pb-1">
              {stats.byVintage.map((v) => {
                const heightPct = Math.max(8, (v.bottles / maxVintage) * 100);
                return (
                  <div
                    key={v.label}
                    className="flex-1 min-w-[34px] h-full flex flex-col items-center justify-end gap-1.5"
                  >
                    <span className="font-mono tabular-nums text-[10px] text-[#bdb2a5]">
                      {v.bottles}
                    </span>
                    <div className="w-full max-w-[32px] flex-1 flex items-end">
                      <div
                        className="w-full rounded-t bg-[#c8a56a]/85 hover:bg-[#e0c38e] transition-colors"
                        style={{ height: `${heightPct}%` }}
                        title={`${v.label} : ${v.bottles} bouteille(s)`}
                      />
                    </div>
                    <span className="font-mono tabular-nums text-[10px] text-[#8a7e72]">
                      {v.label}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Consumed bottles archive */}
      <section className="rounded-2xl border border-white/[0.06] bg-[#12100e] p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-serif text-2xl font-medium text-[#f4efe8]">
            Bouteilles consommées récemment
          </h2>
          <span className="text-xs font-mono tabular-nums text-[#8e8276]">
            {cellar.consumed.length} archivées
          </span>
        </div>

        {cellar.consumed.length === 0 ? (
          <p className="text-sm text-[#8e8276]">
            Lorsque vous sortez une bouteille (-1), elle apparaît ici avec sa date de dégustation.
          </p>
        ) : (
          <div className="divide-y divide-white/[0.05] text-sm">
            {cellar.consumed.slice(0, 12).map((entry) => (
              <div
                key={entry.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
              >
                <div>
                  <span className="text-[#f4efe8] font-medium">{entry.nomDuVin}</span>
                  {entry.millesime && (
                    <span className="font-mono tabular-nums text-xs text-[#c8a56a] ml-2">
                      {entry.millesime}
                    </span>
                  )}
                  <div className="text-xs text-[#8a7e72] mt-0.5">
                    {[entry.couleur, entry.appellation || entry.region, entry.emplacement]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>
                <span className="text-xs font-mono tabular-nums text-[#bdb2a5] shrink-0">
                  {formatShortDate(entry.dateConsommation)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
