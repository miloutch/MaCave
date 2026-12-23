import type { Wine, WineColor } from '../types/cellar';

export const STUDIO_BOTTLE_IMAGES = {
  redBordeaux: '/src/assets/images/bottle_red_bordeaux_1797783925403.jpg',
  redBurgundy: '/src/assets/images/bottle_red_burgundy_1797783926734.jpg',
  white: '/src/assets/images/bottle_white_wine_1797783926420.jpg',
  rose: '/src/assets/images/bottle_rose_provence_1797783927445.jpg',
  champagne: '/src/assets/images/bottle_champagne_1797783926959.jpg',
  sauternes: '/src/assets/images/bottle_sauternes_1797783928095.jpg',
} as const;

const WHITE_KEYWORDS = [
  'chablis',
  'sancerre',
  'pouilly',
  'meursault',
  'puligny',
  'chassagne',
  'montrachet',
  'mersault',
  'corton-charlemagne',
  'chardonnay',
  'sauvignon blanc',
  'riesling',
  'gewurztraminer',
  'viognier',
  'condrieu',
  'chenin',
  'muscadet',
  'savennieres',
  'savennières',
  'vouvray',
  'sancerre',
  'pinot gris',
  'pinot blanc',
  'chateau-chalon',
  'blanc de blancs',
  'entre-deux-mers',
  'pessac-leognan blanc',
];

const CHAMPAGNE_KEYWORDS = [
  'champagne',
  'cremant',
  'crémant',
  'prosecco',
  'cava',
  'franciacorta',
  'brut',
  'extra-brut',
  'blanquette',
  'petillant',
  'pétillant',
  'spumante',
];

const ROSE_KEYWORDS = [
  'rose',
  'rosé',
  'bandol rose',
  'tavel',
  'provence',
  'cotes de provence',
  'côtes de provence',
  'minuty',
  'whispering angel',
  'tempier rose',
  'sancerre rose',
  'clairet',
];

const SWEET_KEYWORDS = [
  'sauternes',
  'barsac',
  'yquem',
  'suduiraut',
  'rieussec',
  'climens',
  'monbazillac',
  'loupiac',
  'ste-croix',
  'sainte-croix',
  'jurancon',
  'jurançon',
  'coteaux du layon',
  'quarts de chaume',
  'bonnezeaux',
  'tokaj',
  'tokaji',
  'vendanges tardives',
  'selection de grains',
  'sélection de grains',
  'moelleux',
  'liquoreux',
  'banyuls',
  'maury',
  'rivesaltes',
  'porto',
];

const BORDEAUX_KEYWORDS = [
  'bordeaux',
  'margaux',
  'pauillac',
  'saint-julien',
  'saint-estephe',
  'saint-estèphe',
  'pessac',
  'graves',
  'haut-medoc',
  'haut-médoc',
  'medoc',
  'médoc',
  'pomerol',
  'saint-emilion',
  'saint-émilion',
  'fronsac',
  'moulis',
  'listrac',
  'lalan',
  'castillon',
  'blaye',
  'cabernet',
  'merlot',
  'chateau ',
  'château ',
];

function stripAccents(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const studioPhotoCache = new Map<string, string>();

/**
 * Resolve the wine's display photo: user custom upload first,
 * otherwise matching studio-lit silhouette photograph inferred from color and metadata.
 */
export function getWinePhotoUrl(
  wine: Pick<Wine, 'photoUrl' | 'couleur' | 'region' | 'appellation' | 'cepages' | 'nom'>
): string {
  if (wine.photoUrl && wine.photoUrl.trim().length > 0) {
    return wine.photoUrl;
  }

  const cacheKey = `${wine.couleur}|${wine.nom || ''}|${wine.region || ''}|${wine.appellation || ''}|${wine.cepages || ''}`;
  const cached = studioPhotoCache.get(cacheKey);
  if (cached) return cached;

  const text = stripAccents(`${wine.nom || ''} ${wine.region || ''} ${wine.appellation || ''} ${wine.cepages || ''}`);
  let resolved: string = STUDIO_BOTTLE_IMAGES.redBurgundy;

  if (wine.couleur === 'Effervescent' || CHAMPAGNE_KEYWORDS.some((kw) => text.includes(stripAccents(kw)))) {
    resolved = STUDIO_BOTTLE_IMAGES.champagne;
  } else if (wine.couleur === 'Liquoreux' || SWEET_KEYWORDS.some((kw) => text.includes(stripAccents(kw)))) {
    resolved = STUDIO_BOTTLE_IMAGES.sauternes;
  } else if (wine.couleur === 'Rosé' || (text.includes('rose') && ROSE_KEYWORDS.some((kw) => text.includes(stripAccents(kw))))) {
    resolved = STUDIO_BOTTLE_IMAGES.rose;
  } else if (wine.couleur === 'Blanc') {
    resolved = STUDIO_BOTTLE_IMAGES.white;
  } else if (wine.couleur === 'Rouge') {
    const isExplicitRedGrapeOrStyle =
      text.includes('cabernet') ||
      text.includes('merlot') ||
      text.includes('pinot noir') ||
      text.includes('syrah') ||
      text.includes('grenache') ||
      text.includes('mourvedre') ||
      text.includes('gamay') ||
      text.includes('malbec') ||
      text.includes('tannat') ||
      text.includes('nebbiolo') ||
      text.includes('sangiovese') ||
      text.includes('tempranillo') ||
      text.includes('rouge');
    // Only fall back to white if CSV defaulted to Rouge and wine has clear white cues with no red cues
    if (!isExplicitRedGrapeOrStyle && WHITE_KEYWORDS.some((kw) => text.includes(stripAccents(kw)))) {
      resolved = STUDIO_BOTTLE_IMAGES.white;
    } else {
      const isBordeaux = BORDEAUX_KEYWORDS.some((kw) => text.includes(stripAccents(kw)));
      resolved = isBordeaux ? STUDIO_BOTTLE_IMAGES.redBordeaux : STUDIO_BOTTLE_IMAGES.redBurgundy;
    }
  }

  if (studioPhotoCache.size > 1000) studioPhotoCache.clear();
  studioPhotoCache.set(cacheKey, resolved);
  return resolved;
}

export interface RackCapsuleStyle {
  outerRing: string;
  innerCap: string;
  textColor: string;
  highlightColor: string;
  bottleGlass: string;
  glassRim: string;
}

/**
 * Realistic 3D horizontal bottle shoulder + forward foil neck capsule gradients
 * for architectural wine-cave rack views.
 */
export const RACK_CAPSULE_STYLES: Record<WineColor, RackCapsuleStyle> = {
  Rouge: {
    outerRing: 'radial-gradient(circle at 38% 30%, #3b1c22 0%, #1d0c10 66%, #0a0406 100%)',
    innerCap: 'radial-gradient(circle at 36% 28%, #ba3c55 0%, #781d31 58%, #3e0b17 100%)',
    textColor: 'text-[#faecef]',
    highlightColor: 'rgba(240, 148, 166, 0.44)',
    bottleGlass:
      'radial-gradient(circle at 50% 42%, #291c18 0%, #181310 46%, #0b0a09 82%, #050505 100%)',
    glassRim: 'rgba(245, 206, 138, 0.34)',
  },
  Blanc: {
    outerRing: 'radial-gradient(circle at 38% 30%, #443b22 0%, #241f11 66%, #0e0c07 100%)',
    innerCap: 'radial-gradient(circle at 36% 28%, #e8cb76 0%, #ae903a 58%, #67521c 100%)',
    textColor: 'text-[#1c1608]',
    highlightColor: 'rgba(255, 238, 174, 0.55)',
    bottleGlass:
      'radial-gradient(circle at 50% 42%, #2a2c1c 0%, #1a1b11 48%, #0d0e09 82%, #060705 100%)',
    glassRim: 'rgba(248, 224, 156, 0.38)',
  },
  Rosé: {
    outerRing: 'radial-gradient(circle at 38% 30%, #4a3336 0%, #26191b 66%, #110a0b 100%)',
    innerCap: 'radial-gradient(circle at 36% 28%, #e5a5b0 0%, #b16575 58%, #6a3340 100%)',
    textColor: 'text-[#fff3f5]',
    highlightColor: 'rgba(245, 198, 207, 0.48)',
    bottleGlass:
      'radial-gradient(circle at 50% 42%, #352726 0%, #211818 48%, #100c0d 82%, #070506 100%)',
    glassRim: 'rgba(248, 212, 186, 0.36)',
  },
  Effervescent: {
    outerRing: 'radial-gradient(circle at 38% 30%, #313326 0%, #1a1b13 66%, #0a0a07 100%)',
    innerCap: 'radial-gradient(circle at 36% 28%, #efe4c2 0%, #bcad80 58%, #746948 100%)',
    textColor: 'text-[#1d190e]',
    highlightColor: 'rgba(255, 246, 214, 0.58)',
    bottleGlass:
      'radial-gradient(circle at 50% 42%, #232a1d 0%, #141911 48%, #0a0d09 82%, #050605 100%)',
    glassRim: 'rgba(250, 232, 178, 0.4)',
  },
  Liquoreux: {
    outerRing: 'radial-gradient(circle at 38% 30%, #442f19 0%, #24180c 66%, #0e0904 100%)',
    innerCap: 'radial-gradient(circle at 36% 28%, #eca958 0%, #b46e21 58%, #62370b 100%)',
    textColor: 'text-[#fff6e9]',
    highlightColor: 'rgba(252, 206, 134, 0.5)',
    bottleGlass:
      'radial-gradient(circle at 50% 42%, #332515 0%, #1e160c 48%, #0f0b06 82%, #060403 100%)',
    glassRim: 'rgba(250, 208, 138, 0.4)',
  },
};

export function formatShortVintage(millesime: number | null): string {
  if (!millesime) return 'NM';
  return String(millesime).slice(-2);
}

export interface BottleFormatBadge {
  short: string;
  label: string;
  factor75cl: number;
}

/**
 * Identify non-standard bottle formats for visual cueing in racks/lists
 * and 75cl-equivalent cellar volume calculation.
 */
export function getBottleFormatBadge(formatBouteille?: string | null): BottleFormatBadge | null {
  const raw = (formatBouteille ?? '').trim();
  if (!raw) return null;
  const n = stripAccents(raw);
  if (n.includes('mathusalem') || n.includes('methuselah') || n.includes('600')) {
    return { short: 'Ma', label: 'Mathusalem (6 L)', factor75cl: 8 };
  }
  if (n.includes('rehoboam') || n.includes('450')) {
    return { short: 'R', label: 'Réhoboam (4,5 L)', factor75cl: 6 };
  }
  if (n.includes('jeroboam') || n.includes('double magnum') || n.includes('300') || n.includes('3 l')) {
    return { short: 'J', label: 'Jéroboam (3 L)', factor75cl: 4 };
  }
  if (n.includes('magnum') || n.includes('150') || n.includes('1,5 l') || n.includes('1.5 l')) {
    return { short: 'M', label: 'Magnum (1,5 L)', factor75cl: 2 };
  }
  if (n.includes('demi') || n.includes('37,5') || n.includes('37.5') || n.includes('375') || n.includes('fillette')) {
    return { short: '½', label: 'Demi-bouteille (37,5 cl)', factor75cl: 0.5 };
  }
  if (n.includes('clavelin') || n.includes('62 cl') || n.includes('620')) {
    return { short: 'Cl', label: 'Clavelin (62 cl)', factor75cl: 62 / 75 };
  }
  return null;
}

