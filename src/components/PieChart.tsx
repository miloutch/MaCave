import { useState, useMemo } from 'react';

export interface PieSlice {
  id: string;
  label: string;
  value: number;
  color: string;
  sublabel?: string;
}

interface PieChartProps {
  slices: PieSlice[];
  size?: number;
  innerRadiusRatio?: number; // 0 = full camembert (pie), 0.55..0.72 = donut
  centerValue?: string;
  centerLabel?: string;
  ariaLabel: string;
  emptyLabel?: string;
  onSliceClick?: (slice: PieSlice) => void;
  showLegend?: boolean;
  unit?: string;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function buildArcPath(
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  startAngle: number,
  endAngle: number
): string {
  const largeArc = endAngle - startAngle > 180 ? 1 : 0;
  const p1 = polarToCartesian(cx, cy, outerR, startAngle);
  const p2 = polarToCartesian(cx, cy, outerR, endAngle);

  if (innerR <= 0) {
    return [
      `M ${cx} ${cy}`,
      `L ${p1.x} ${p1.y}`,
      `A ${outerR} ${outerR} 0 ${largeArc} 1 ${p2.x} ${p2.y}`,
      'Z',
    ].join(' ');
  }

  const p3 = polarToCartesian(cx, cy, innerR, endAngle);
  const p4 = polarToCartesian(cx, cy, innerR, startAngle);
  return [
    `M ${p1.x} ${p1.y}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 1 ${p2.x} ${p2.y}`,
    `L ${p3.x} ${p3.y}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 0 ${p4.x} ${p4.y}`,
    'Z',
  ].join(' ');
}

export function PieChart({
  slices,
  size = 160,
  innerRadiusRatio = 0,
  centerValue,
  centerLabel,
  ariaLabel,
  emptyLabel = 'Aucune donnée',
  onSliceClick,
  showLegend = true,
  unit = 'bt',
}: PieChartProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const visibleSlices = useMemo(() => slices.filter((s) => s.value > 0), [slices]);
  const total = useMemo(
    () => visibleSlices.reduce((acc, s) => acc + s.value, 0),
    [visibleSlices]
  );

  const cx = 100;
  const cy = 100;
  const outerR = 86;
  const innerR = Math.max(0, Math.min(0.85, innerRadiusRatio)) * outerR;

  const computed = useMemo(() => {
    let angle = 0;
    return visibleSlices.map((slice) => {
      const ratio = total > 0 ? slice.value / total : 0;
      const sweep = ratio * 360;
      const startAngle = angle;
      const endAngle = angle + sweep;
      angle = endAngle;
      return {
        ...slice,
        ratio,
        startAngle,
        endAngle,
        pct: Math.round(ratio * 100),
      };
    });
  }, [visibleSlices, total]);

  const activeSlice = hoveredId ? computed.find((s) => s.id === hoveredId) ?? null : null;

  if (total <= 0) {
    return (
      <div className="flex items-center gap-4 text-sm text-cellar-muted">
        <div
          style={{ width: size, height: size }}
          className="rounded-full border border-dashed border-cellar-border bg-cellar-elevated/60 flex items-center justify-center shrink-0 text-center px-3 text-[11px]"
        >
          {emptyLabel}
        </div>
      </div>
    );
  }

  const interactive = Boolean(onSliceClick);

  return (
    <div className="flex flex-col sm:flex-row items-center gap-5 w-full">
      <div
        className="relative shrink-0"
        style={{ width: size, height: size }}
      >
        <svg
          viewBox="0 0 200 200"
          className="w-full h-full overflow-visible"
          role="img"
          aria-label={ariaLabel}
        >
          {computed.length === 1 ? (
            innerR <= 0 ? (
              <circle
                cx={cx}
                cy={cy}
                r={outerR}
                fill={computed[0].color}
                stroke="var(--c-surface)"
                strokeWidth="2"
                className={interactive ? 'cursor-pointer transition-transform origin-center hover:scale-[1.03]' : ''}
                onMouseEnter={() => setHoveredId(computed[0].id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={() => onSliceClick?.(computed[0])}
              >
                <title>{`${computed[0].label} : ${computed[0].value} ${unit} (100%)`}</title>
              </circle>
            ) : (
              <circle
                cx={cx}
                cy={cy}
                r={(outerR + innerR) / 2}
                fill="none"
                stroke={computed[0].color}
                strokeWidth={outerR - innerR}
                className={interactive ? 'cursor-pointer transition-opacity' : ''}
                onMouseEnter={() => setHoveredId(computed[0].id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={() => onSliceClick?.(computed[0])}
              >
                <title>{`${computed[0].label} : ${computed[0].value} ${unit} (100%)`}</title>
              </circle>
            )
          ) : (
            computed.map((slice) => {
              const isHovered = hoveredId === slice.id;
              const isDimmed = hoveredId !== null && !isHovered;
              const midAngle = (slice.startAngle + slice.endAngle) / 2;
              const offset = isHovered ? 4 : 0;
              const dx = Math.cos(((midAngle - 90) * Math.PI) / 180) * offset;
              const dy = Math.sin(((midAngle - 90) * Math.PI) / 180) * offset;

              return (
                <path
                  key={slice.id}
                  d={buildArcPath(cx, cy, outerR, innerR, slice.startAngle, slice.endAngle)}
                  fill={slice.color}
                  stroke="var(--c-surface)"
                  strokeWidth="2"
                  strokeLinejoin="round"
                  transform={offset > 0 ? `translate(${dx} ${dy})` : undefined}
                  opacity={isDimmed ? 0.45 : 1}
                  className={`transition-all duration-150 ${interactive ? 'cursor-pointer' : ''}`}
                  onMouseEnter={() => setHoveredId(slice.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => onSliceClick?.(slice)}
                >
                  <title>{`${slice.label} : ${slice.value} ${unit} (${slice.pct}%)`}</title>
                </path>
              );
            })
          )}
        </svg>

        {innerR > 0 && (centerValue || centerLabel || activeSlice) && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-3">
            <span className="font-mono text-xl font-medium text-cellar-text tabular-nums leading-tight">
              {activeSlice ? activeSlice.value : centerValue ?? total}
            </span>
            <span className="text-[10px] text-cellar-muted leading-tight mt-0.5 truncate max-w-full">
              {activeSlice ? `${activeSlice.label} (${activeSlice.pct}%)` : centerLabel}
            </span>
          </div>
        )}
      </div>

      {showLegend && (
        <div className="flex-1 w-full space-y-1.5 text-sm min-w-0">
          {computed.map((slice) => {
            const isHovered = hoveredId === slice.id;
            const Tag = interactive ? 'button' : 'div';
            return (
              <Tag
                key={slice.id}
                {...(interactive
                  ? {
                      type: 'button' as const,
                      onClick: () => onSliceClick?.(slice),
                    }
                  : {})}
                onMouseEnter={() => setHoveredId(slice.id)}
                onMouseLeave={() => setHoveredId(null)}
                className={`w-full flex items-center justify-between gap-3 px-2 py-1 rounded-lg transition-colors text-left ${
                  interactive ? 'cursor-pointer hover:bg-cellar-elevated' : ''
                } ${isHovered ? 'bg-cellar-elevated' : ''}`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    aria-hidden="true"
                    className="w-2.5 h-2.5 rounded-sm shrink-0"
                    style={{ backgroundColor: slice.color }}
                  />
                  <span className="text-cellar-text text-xs sm:text-sm truncate">
                    {slice.label}
                  </span>
                </div>
                <div className="flex items-center gap-2.5 shrink-0 font-mono tabular-nums text-xs">
                  <span className="text-cellar-text">
                    {slice.value}
                    {unit ? ` ${unit}` : ''}
                  </span>
                  <span className="text-cellar-muted w-9 text-right">{slice.pct}%</span>
                </div>
              </Tag>
            );
          })}
        </div>
      )}
    </div>
  );
}
