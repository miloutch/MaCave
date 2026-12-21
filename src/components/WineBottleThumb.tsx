import { useEffect, useState } from 'react';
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

export function WineBottleThumb({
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
        className={`${dims} shrink-0 bg-[#1a1613] border border-white/[0.08] flex items-center justify-center ${className}`}
      >
        <WineIcon className="w-4 h-4 text-[#8a7e72]" aria-hidden="true" />
      </div>
    );
  }

  return (
    <div
      className={`${dims} shrink-0 relative overflow-hidden ring-1 ring-white/[0.1] ${
        isReal ? 'bg-[#f6f3ee]' : 'bg-[#110f0d]'
      } ${className}`}
    >
      <img
        src={src}
        alt={`Bouteille ${wine.nom}`}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={
          isReal
            ? 'w-full h-full object-contain object-center p-0.5'
            : 'w-full h-full object-cover object-center'
        }
      />
    </div>
  );
}
