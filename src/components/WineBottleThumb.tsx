import { memo, useEffect, useState } from 'react';
import { Wine as WineIcon } from 'lucide-react';
import type { Wine } from '../types/cellar';
import { getWinePhotoUrl } from '../utils/winePhoto';
import { hasRealBottlePhoto } from '../utils/photoClient';

interface WineBottleThumbProps {
  wine: Pick<
    Wine,
    'photoUrl' | 'photoSource' | 'couleur' | 'region' | 'appellation' | 'cepages' | 'nom'
  >;
  size?: 'xs' | 'sm' | 'md' | 'hero';
  className?: string;
}

export const WineBottleThumb = memo(function WineBottleThumb({
  wine,
  size = 'sm',
  className = '',
}: WineBottleThumbProps) {
  const src = getWinePhotoUrl(wine);
  const isReal = hasRealBottlePhoto(wine);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const dims =
    size === 'xs'
      ? 'w-8 h-11 rounded-md'
      : size === 'sm'
        ? 'w-11 h-14 rounded-lg'
        : size === 'md'
          ? 'w-16 h-22 rounded-lg'
          : 'w-28 h-38 md:w-32 md:h-44 rounded-xl';

  if (failed) {
    return (
      <div
        className={`${dims} shrink-0 bg-cellar-elevated border border-cellar-border flex items-center justify-center ${className}`}
      >
        <WineIcon className="w-4 h-4 text-cellar-muted" aria-hidden="true" />
      </div>
    );
  }

  return (
    <div
      className={`${dims} shrink-0 relative overflow-hidden ring-1 ring-black/[0.08] dark:ring-white/[0.1] ${
        isReal ? 'bg-[#ffffff]' : 'bg-[#111318]'
      } ${className}`}
    >
      <img
        src={src}
        alt={`Bouteille ${wine.nom}`}
        referrerPolicy="no-referrer"
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className={
          isReal
            ? 'w-full h-full object-contain object-center p-0.5'
            : 'w-full h-full object-cover object-center'
        }
      />
    </div>
  );
});
