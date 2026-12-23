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

  const text = stripAccents(`${wine.nom || ''} ${wine.region || ''} ${wine.appellation || ''} ${wine.cepages || ''}`);

  if (wine.couleur === 'Effervescent' || CHAMPAGNE_KEYWORDS.some((kw) => text.includes(stripAccents(kw)))) {
    return STUDIO_BOTTLE_IMAGES.champagne;
  }
  if (wine.couleur === 'Liquoreux' || SWEET_KEYWORDS.some((kw) => text.includes(stripAccents(kw)))) {
    return STUDIO_BOTTLE_IMAGES.sauternes;
  }
  if (wine.couleur === 'Rosé' || (text.includes('rose') && ROSE_KEYWORDS.some((kw) => text.includes(stripAccents(kw))))) {
    return STUDIO_BOTTLE_IMAGES.rose;
  }
  if (wine.couleur === 'Blanc') {
    return STUDIO_BOTTLE_IMAGES.white;
  }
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

  if (wine.couleur === 'Rouge') {
    // Only fall back to white if CSV defaulted to Rouge and wine has clear white cues with no red cues
    if (!isExplicitRedGrapeOrStyle && WHITE_KEYWORDS.some((kw) => text.includes(stripAccents(kw)))) {
      return STUDIO_BOTTLE_IMAGES.white;
    }
    const isBordeaux = BORDEAUX_KEYWORDS.some((kw) => text.includes(stripAccents(kw)));
    return isBordeaux ? STUDIO_BOTTLE_IMAGES.redBordeaux : STUDIO_BOTTLE_IMAGES.redBurgundy;
  }

  return STUDIO_BOTTLE_IMAGES.redBurgundy;
}

export interface RackCapsuleStyle {
  outerRing: string;
  innerCap: string;
  textColor: string;
  highlightColor: string;
}

/**
 * Realistic top-down / face-on bottle neck & foil capsule CSS gradients
 * for PLOC-style bottle rack view.
 */
export const RACK_CAPSULE_STYLES: Record<WineColor, RackCapsuleStyle> = {
  Rouge: {
    outerRing: 'radial-gradient(circle at 35% 30%, #2f1a1d 0%, #1a0d10 65%, #0c0607 100%)',
    innerCap: 'radial-gradient(circle at 34% 28%, #a6344b 0%, #6e1c2e 58%, #3f0e19 100%)',
    textColor: 'text-[#f7e7ea]',
    highlightColor: 'rgba(227, 130, 148, 0.35)',
  },
  Blanc: {
    outerRing: 'radial-gradient(circle at 35% 30%, #3d3621 0%, #211d11 65%, #100e08 100%)',
    innerCap: 'radial-gradient(circle at 34% 28%, #dfc373 0%, #a68b3d 60%, #695521 100%)',
    textColor: 'text-[#1c1608]',
    highlightColor: 'rgba(242, 221, 152, 0.45)',
  },
  Rosé: {
    outerRing: 'radial-gradient(circle at 35% 30%, #463234 0%, #24191b 65%, #120c0d 100%)',
    innerCap: 'radial-gradient(circle at 34% 28%, #dfa1ab 0%, #ad6473 60%, #6b3642 100%)',
    textColor: 'text-[#fff3f5]',
    highlightColor: 'rgba(240, 189, 198, 0.4)',
  },
  Effervescent: {
    outerRing: 'radial-gradient(circle at 35% 30%, #2c2d23 0%, #181812 65%, #0b0b08 100%)',
    innerCap: 'radial-gradient(circle at 34% 28%, #e8dec0 0%, #b5a77e 58%, #73684a 100%)',
    textColor: 'text-[#1f1b10]',
    highlightColor: 'rgba(245, 236, 206, 0.5)',
  },
  Liquoreux: {
    outerRing: 'radial-gradient(circle at 35% 30%, #3d2c19 0%, #21170c 65%, #100b05 100%)',
    innerCap: 'radial-gradient(circle at 34% 28%, #e6a455 0%, #ab6a21 60%, #633a0d 100%)',
    textColor: 'text-[#fff5e6]',
    highlightColor: 'rgba(245, 192, 120, 0.45)',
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

