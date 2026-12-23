import { memo } from 'react';
import type { WineColor } from '../types/cellar';
import { formatShortVintage, RACK_CAPSULE_STYLES } from '../utils/winePhoto';

interface RackBottleVisualProps {
  color: WineColor;
  millesime: number | null;
  size?: 'compact' | 'standard';
  /** Optional dim state for background / spotlighted racks */
  dimmed?: boolean;
}

const CONTACT_SHADOW_BG =
  'radial-gradient(ellipse at 50% 50%, rgba(0, 0, 0, 0.92) 0%, rgba(0, 0, 0, 0.5) 56%, transparent 100%)';

const SHOULDER_HIGHLIGHT_BG =
  'radial-gradient(ellipse at 50% 0%, rgba(255, 236, 188, 0.36) 0%, rgba(255, 224, 158, 0.08) 55%, transparent 100%), radial-gradient(ellipse 68% 22% at 50% 96%, rgba(223, 185, 118, 0.14) 0%, transparent 100%)';

/**
 * 3D horizontal bottle silhouette inside a recessed cellar cubby:
 * Uses pure radial-gradients (zero per-bottle Gaussian blur filters) and minimal box-shadows
 * so even 150+ bottle racks render smoothly at 60fps.
 */
export const RackBottleVisual = memo(function RackBottleVisual({
  color,
  millesime,
  size = 'standard',
  dimmed = false,
}: RackBottleVisualProps) {
  const cap = RACK_CAPSULE_STYLES[color];
  const isCompact = size === 'compact';

  return (
    <>
      {/* Cast shelf contact shadow underneath the bottle shoulder (gradient, zero blur filter) */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-[3px] left-[4%] right-[4%] h-[9px] rounded-full"
        style={{ background: CONTACT_SHADOW_BG }}
      />

      {/* Wide deep-glass bottle shoulder resting horizontally inside the dark alcove */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-full border-t border-b"
        style={{
          background: cap.bottleGlass,
          borderTopColor: cap.glassRim,
          borderBottomColor: 'rgba(0, 0, 0, 0.92)',
        }}
      />

      {/* Combined upper LED specular arc + subtle lower warm wood bounce */}
      {!dimmed && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-[2px] bottom-[3px] left-[16%] right-[16%] rounded-full"
          style={{ background: SHOULDER_HIGHLIGHT_BG }}
        />
      )}

      {/* Forward-projecting cylindrical bottle neck & crimped foil sleeve (offset downward for 3D foreshortening) */}
      <span
        className={`relative flex items-center justify-center rounded-full border border-white/10 ${
          isCompact
            ? 'w-[22px] h-[22px] sm:w-[25px] sm:h-[25px] translate-y-[2px]'
            : 'w-[25px] h-[25px] sm:w-[29px] sm:h-[29px] translate-y-[3px]'
        }`}
        style={{
          background: cap.outerRing,
          boxShadow: '0 4px 8px rgba(0, 0, 0, 0.88)',
        }}
      >
        {/* Metallic foil top cap with engraved vintage */}
        <span
          className={`w-[76%] h-[76%] rounded-full flex items-center justify-center relative overflow-hidden border-t border-b ${cap.textColor}`}
          style={{
            background: cap.innerCap,
            borderTopColor: cap.highlightColor,
            borderBottomColor: 'rgba(0, 0, 0, 0.58)',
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
});
