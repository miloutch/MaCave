import { useMemo } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { CellarData, WineColor } from '../types/cellar';
import { computeZoneBreakdowns } from '../utils/stats';
import { formatEuro, WINE_COLOR_TOKENS } from '../utils/wineTheme';
import { PieChart, type PieSlice } from './PieChart';

interface CavePieOverviewProps {
  cellar: CellarData;
  onOpenZoneRack?: (zoneName: string) => void;
  onFilterByZoneColor?: (zoneName: string, color?: WineColor) => void;
  compact?: boolean;
}

const ZONE_PALETTE = [
  '#9e2e45',
  '#c8a856',
  '#c97d8b',
  '#7d6c56',
  '#d48c3b',
  '#6e8275',
  '#8c5a7a',
  '#5d7285',
];

export function CavePieOverview({
  cellar,
  onOpenZoneRack,
  onFilterByZoneColor,
  compact = false,
}: CavePieOverviewProps) {
  const zones = useMemo(() => computeZoneBreakdowns(cellar), [cellar]);
  const totalPlaced = useMemo(
    () => zones.reduce((acc, z) => acc + z.occupied, 0),
    [zones]
  );
  const totalCapacity = useMemo(
    () => zones.reduce((acc, z) => acc + z.capacity, 0),
    [zones]
  );
  const unplacedCount = cellar.unplaced.length;

  const globalSlices: PieSlice[] = useMemo(() => {
    const list: PieSlice[] = zones.map((z, idx) => ({
      id: `zone:${z.nom}`,
      label: z.nom,
      value: z.occupied,
      color: ZONE_PALETTE[idx % ZONE_PALETTE.length],
    }));
    if (unplacedCount > 0) {
      list.push({
        id: 'zone:__unplaced__',
        label: 'À placer',
        value: unplacedCount,
        color: '#4c443c',
      });
    }
    return list;
  }, [zones, unplacedCount]);

  if (zones.length === 0) {
    return (
      <div className="rounded-2xl border border-cellar-border bg-cellar-surface p-10 text-center text-sm text-cellar-muted">
        Aucun casier configuré pour l’affichage en camembert.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Global distribution pie chart across racks */}
      <section className="rounded-2xl border border-cellar-border bg-cellar-surface p-6 space-y-5 shadow-sm dark:shadow-none">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h2 className="font-serif text-2xl font-medium text-cellar-text">
              Répartition par casier
            </h2>
            <p className="text-xs text-cellar-muted mt-1 tabular-nums">
              {totalPlaced} / {totalCapacity} emplacements occupés
              {totalCapacity > 0 ? ` (${Math.round((totalPlaced / totalCapacity) * 100)}%)` : ''}
              {unplacedCount > 0 ? ` · ${unplacedCount} à placer` : ''}
            </p>
          </div>
          {onFilterByZoneColor && (
            <span className="text-xs text-cellar-muted">
              Cliquez sur une part pour filtrer la liste des vins
            </span>
          )}
        </div>

        <PieChart
          slices={globalSlices}
          size={compact ? 156 : 188}
          innerRadiusRatio={0}
          ariaLabel="Camembert de répartition des bouteilles par casier"
          emptyLabel="Cave vide"
          onSliceClick={
            onFilterByZoneColor
              ? (slice) => {
                  const zoneName = slice.id.replace(/^zone:/, '');
                  onFilterByZoneColor(zoneName);
                }
              : undefined
          }
        />
      </section>

      {/* Per-casier camembert cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {zones.map((z) => {
          const fillPct = z.capacity > 0 ? Math.round((z.occupied / z.capacity) * 100) : 0;
          const slices: PieSlice[] = z.byColor.map((c) => ({
            id: `color:${c.color}`,
            label: c.color,
            value: c.bottles,
            color: WINE_COLOR_TOKENS[c.color].barFill,
          }));
          if (z.empty > 0) {
            slices.push({
              id: 'empty',
              label: 'Libres',
              value: z.empty,
              color: 'var(--c-elevated)',
            });
          }

          return (
            <section
              key={z.id}
              className="rounded-2xl border border-cellar-border bg-cellar-surface p-6 space-y-4 flex flex-col justify-between shadow-sm dark:shadow-none"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-serif text-2xl font-medium text-cellar-text truncate">
                    {z.nom}
                  </h3>
                  <p className="text-xs text-cellar-muted mt-1 tabular-nums">
                    {z.occupied} / {z.capacity} emplacements ({fillPct}%) · {z.references}{' '}
                    {z.references > 1 ? 'références' : 'référence'}
                    {z.estimatedValue > 0 ? ` · ${formatEuro(z.estimatedValue)}` : ''}
                  </p>
                  {z.description && !compact && (
                    <p className="text-xs text-cellar-muted mt-1 truncate">{z.description}</p>
                  )}
                </div>

                {onOpenZoneRack && (
                  <button
                    type="button"
                    onClick={() => onOpenZoneRack(z.nom)}
                    className="min-h-[38px] px-3.5 rounded-full border border-cellar-border bg-cellar-elevated/60 hover:bg-cellar-hover hover:border-cellar-gold/55 text-xs font-medium text-cellar-gold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                  >
                    <span>Ouvrir</span>
                    <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              <PieChart
                slices={slices}
                size={148}
                innerRadiusRatio={0}
                ariaLabel={`Camembert du casier ${z.nom}`}
                emptyLabel="Casier vide"
                unit="pl."
                onSliceClick={
                  onFilterByZoneColor
                    ? (slice) => {
                        if (slice.id === 'empty') {
                          onOpenZoneRack?.(z.nom);
                          return;
                        }
                        const color = slice.id.replace(/^color:/, '') as WineColor;
                        onFilterByZoneColor(z.nom, color);
                      }
                    : undefined
                }
              />
            </section>
          );
        })}
      </div>
    </div>
  );
}
