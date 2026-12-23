import type { WineColor } from '../types/cellar';
import { formatShortVintage, RACK_CAPSULE_STYLES } from '../utils/winePhoto';

interface RackBottleVisualProps {
  color: WineColor;
  millesime: number | null;
  size?: 'compact' | 'standard';
  /** Optional dim state for background / spotlighted racks */
  dimmed?: boolean;
}

/**
 * 3D horizontal bottle silhouette inside a recessed cellar cubby:
 * 1. Cast contact shadow on the wooden cradle/shelf
 * 2. Wide deep-glass bottle body/shoulder receding into cubby shadows with warm top LED crescent
 * 3. Smaller forward-projecting cylindrical foil neck & crimped metallic capsule
 */
export function RackBottleVisual({
  color,
  millesime,
  size = 'standard',
  dimmed = false,
}: RackBottleVisualProps) {
  const cap = RACK_CAPSULE_STYLES[color];
  const isCompact = size === 'compact';

  return (
    <>
      {/* Cast shelf contact shadow underneath the bottle shoulder */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-[3px] left-[8%] right-[8%] h-[7px] rounded-full bg-black/90 blur-[2px]"
      />

      {/* Wide deep-glass bottle shoulder resting horizontally inside the dark alcove */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-full"
        style={{
          background: cap.bottleGlass,
          boxShadow: `inset 0 3px 5px ${cap.glassRim}, inset 0 -6px 9px rgba(0, 0, 0, 0.96), 0 5px 12px rgba(0, 0, 0, 0.92)`,
        }}
      />

      {/* Curved upper glass shoulder specular arc from overhead shelf LED */}
      {!dimmed && (
        <>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-[2px] left-[16%] right-[16%] h-[34%] rounded-full"
            style={{
              background:
                'radial-gradient(ellipse at 50% 0%, rgba(255, 236, 188, 0.34) 0%, rgba(255, 224, 158, 0.09) 55%, transparent 100%)',
            }}
          />
          {/* Subtle lower warm wood bounce reflection on the dark bottle belly */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-[3px] left-[26%] right-[26%] h-[16%] rounded-full"
            style={{
              background:
                'radial-gradient(ellipse at 50% 100%, rgba(223, 185, 118, 0.14) 0%, transparent 100%)',
            }}
          />
        </>
      )}

      {/* Forward-projecting cylindrical bottle neck & crimped foil sleeve (offset downward for 3D foreshortening) */}
      <span
        className={`relative flex items-center justify-center rounded-full ${
          isCompact
            ? 'w-[22px] h-[22px] sm:w-[25px] sm:h-[25px] translate-y-[2px]'
            : 'w-[25px] h-[25px] sm:w-[29px] sm:h-[29px] translate-y-[3px]'
        }`}
        style={{
          background: cap.outerRing,
          boxShadow:
            '0 5px 10px rgba(0, 0, 0, 0.95), 0 1px 0 rgba(0, 0, 0, 0.95), 0 0 0 1px rgba(255, 255, 255, 0.09), inset 0 1.5px 2px rgba(255, 236, 198, 0.28)',
        }}
      >
        {/* Metallic foil top cap with engraved vintage */}
        <span
          className={`w-[76%] h-[76%] rounded-full flex items-center justify-center relative overflow-hidden ${cap.textColor}`}
          style={{
            background: cap.innerCap,
            boxShadow: `inset 0 1.5px 2.5px ${cap.highlightColor}, inset 0 -2px 3.5px rgba(0, 0, 0, 0.62)`,
          }}
        >
          <span
            className={`font-mono font-semibold tabular-nums tracking-tight leading-none ${
              isCompact ? 'text-[8px] sm:text-[9px]' : 'text-[9px] sm:text-[10px]'
            }`}
          >
            {formatShortVintage(millesime)}
          </span>
        </span>
      </span>
    </>
  );
}
