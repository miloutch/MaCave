import dns from 'dns/promises';
import net from 'net';

const SEARCH_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const ALLOWED_IMAGE_MIME = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = 1_800_000; // 1.8 MB cap
const MIN_IMAGE_BYTES = 1_500; // reject 1x1 tracking pixels

const FRENCH_SHOPIFY_CAVISTES = [
  'https://www.millesimes.com',
  'https://lacrypteduvin.fr',
  'https://www.lepetitballon.com',
  'https://www.petitescaves.com',
  'https://www.champmarket.com',
  'https://www.mareehaute.vin',
  'https://gnarlyvines.co.uk',
  'https://parched.wine',
  'https://www.vervewine.com',
  'https://primalwine.com',
  'https://www.crushwineco.com',
  'https://www.morenaturalwine.com',
  'https://www.thegoodwineshop.co.uk',
  'https://www.shrinetothevine.co.uk',
];

const BLOCKED_HOST_TERMS = [
  'shutterstock',
  'istockphoto',
  'gettyimages',
  'alamy',
  'dreamstime',
  '123rf',
  'depositphotos',
  'vecteezy',
  'stock.adobe',
  'pinterest',
  'etsy',
  'ebay',
];

const PREFERRED_WINE_DOMAINS = [
  'millesima',
  'millesimes.com',
  'ct-static.com',
  'cellartracker',
  'idealwine',
  'lacrypteduvin',
  'lepetitballon',
  'petitescaves',
  'champmarket',
  'thewinesociety',
  'vinmonopolet',
  'wwxplorer',
  'lavinia',
  'vinatis',
  'vivino',
  'nicolas.com',
  'wine-searcher',
  'moncopaincaviste',
  'worldwebwines',
  'decantalo',
  'chateaunet',
  'comptoirdesmillesimes',
  'caves-carriere',
  'vin-malin',
  'saq.com',
  'vino.com',
  'biovino.fr',
  'avintures.fr',
  'prestige-cellar',
  'cotedorfinewines',
  'viniou.fr',
  'cavissima',
  'twil.fr',
  'cashvin',
  'vins-et-millesimes',
  'wine.com',
  'totalwine',
  'klwines',
  'mareehaute',
  'gnarlyvines',
  'parched.wine',
  'vervewine',
  'primalwine',
  'crushwineco',
  'morenaturalwine',
  'thegoodwineshop',
  'shrinetothevine',
];

const SHOPIFY_HOST_COOLDOWN_UNTIL = new Map<string, number>();
const DDG_MIN_INTERVAL_MS = 850;
let ddgCooldownUntil = 0;
let ddgLastRequestAt = 0;
let ddgQueue: Promise<unknown> = Promise.resolve();

const BING_MIN_INTERVAL_MS = 160;
let bingCooldownUntil = 0;
let bingLastRequestAt = 0;
let bingQueue: Promise<unknown> = Promise.resolve();

export function decodeHtmlEntities(raw: string): string {
  return String(raw || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#0?39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface WinePhotoQueryInput {
  idVin?: string;
  nom: string;
  producteur?: string;
  millesime?: number | null;
  appellation?: string;
  region?: string;
  couleur?: string;
}

export interface WinePhotoCandidate {
  title: string;
  sourceUrl: string;
  imageUrl: string;
  thumbnailUrl: string;
  width: number;
  height: number;
  domain: string;
  score: number;
}

export function stripAccentsLower(s: string): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function slugifyWineName(s: string): string {
  return stripAccentsLower(s)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function cleanPlocSearchTerm(raw: string): string {
  return String(raw || '')
    .replace(/\([^)]*\)/g, ' ') // strip "(75cl)", "(Magnum)", "(Bio)", etc.
    .replace(/\b(19[5-9]\d|20[0-3]\d)\b/g, ' ') // strip inline vintage years from query text
    .replace(/\b(75|750|150|1500|37\.5|375|50|500)\s*(cl|ml|l)\b/gi, ' ')
    .replace(/\b(magnum|jeroboam|jéroboam|demi-bouteille|demi|bib|bag-in-box|caisse|lot de \d+)\b/gi, ' ')
    .replace(/\b(earl|scea|sarl|sas|sasu|sa|sci|gaec|eurl|scop|gfa|cave\s+cooperative|coop(?:érative|erative)?)\b/gi, ' ')
    .replace(/\bdom\.?\s+/gi, 'Domaine ')
    .replace(/\bch\.?\s+/gi, 'Château ')
    .replace(/\bste\.?([\s\-])/gi, 'Sainte$1')
    .replace(/\bst\.?([\s\-])/gi, 'Saint$1')
    .replace(/\b(bio|biodynamie|demeter|hve|vdf|aoc|aop|igp|nm|nv)\b/gi, ' ')
    .replace(/[^\p{L}\p{N}'’\-° ]+/gu, ' ')
    .replace(/\s+\d{1,2}\s*$/g, '') // strip stray trailing export counts like "Château d'Yquem Sauternes 10"
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—]+|[\s\-–—]+$/g, '')
    .trim();
}

export function tokenizeForMatch(s: string): string[] {
  const stopWords = new Set([
    'le',
    'la',
    'les',
    'de',
    'du',
    'des',
    'et',
    'en',
    'au',
    'aux',
    'a',
    'd',
    'l',
    'vin',
    'vins',
    'bouteille',
    'magnum',
    'rouge',
    'blanc',
    'rose',
    'cl',
    '75',
    '750',
    '150',
    'ml',
    'aoc',
    'aop',
    'igp',
    'vdf',
    'cru',
    '1er',
    'premier',
    'grand',
    'classe',
    'domaine',
    'domaines',
    'dom',
    'maison',
    'chateau',
    'ch',
    'earl',
    'scea',
    'sarl',
    'sas',
    'sasu',
    'sa',
    'sci',
    'gaec',
    'eurl',
    'gfa',
    'vignoble',
    'vignobles',
    'propriete',
    'coop',
    'cooperative',
    'bio',
    'biodynamie',
    'demeter',
    'hve',
  ]);
  return stripAccentsLower(s)
    .replace(/\bst[- ]/g, 'saint ')
    .replace(/\bste[- ]/g, 'sainte ')
    .replace(/\bnuit(?=[\s\-]saint[\s\-]georges)/g, 'nuits')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !stopWords.has(tok) && !/^\d+(?:cl|ml)$/.test(tok));
}

/**
 * Build a concise French search query designed to hit real bottle & label photos
 * without duplicating words shared between producer and wine name.
 */
export function buildBottlePhotoQuery(
  input: WinePhotoQueryInput,
  options?: { includeVintage?: boolean }
): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  const includeVintage = options?.includeVintage !== false;

  const addUniqueWords = (raw: string | undefined, skipSeenWords = false) => {
    if (!raw) return;
    const clean = cleanPlocSearchTerm(raw);
    if (!clean) return;
    const tokens = tokenizeForMatch(clean);
    if (tokens.length === 0) return;

    if (!skipSeenWords) {
      if (!tokens.some((t) => !seen.has(t))) return;
      parts.push(clean);
      for (const t of tokens) seen.add(t);
      return;
    }

    // Deduplicate overlapping producer tokens when wine name starts with producer (e.g. "Domaine Bartschi" + "Domaine Bärtschi Bugey")
    const kept: string[] = [];
    for (const word of clean.split(/\s+/)) {
      const wToks = tokenizeForMatch(word);
      if (wToks.length === 0) {
        if (kept.length > 0) kept.push(word);
        continue;
      }
      if (wToks.some((t) => !seen.has(t))) {
        kept.push(word);
        for (const t of wToks) seen.add(t);
      }
    }
    while (kept.length > 0 && tokenizeForMatch(kept[kept.length - 1]).length === 0) {
      kept.pop();
    }
    if (kept.length > 0) {
      parts.push(kept.join(' '));
    }
  };

  addUniqueWords(input.producteur, false);
  addUniqueWords(input.nom, parts.length > 0);
  addUniqueWords(input.appellation, parts.length > 0);
  if (includeVintage && input.millesime && input.millesime >= 1900 && input.millesime <= 2035) {
    parts.push(String(input.millesime));
  }
  parts.push('bouteille vin');
  return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

/**
 * Build a concise caviste product-search query (includes appellation when distinctive,
 * e.g. "Marthe Henry Maranges", without "bouteille vin" suffix so store search matches accurately).
 */
export function buildCavisteQuery(input: WinePhotoQueryInput): string {
  const parts: string[] = [];
  const seen = new Set<string>();

  const addUnique = (raw: string | undefined, skipSeenWords = false) => {
    if (!raw) return;
    const clean = cleanPlocSearchTerm(raw);
    if (!clean) return;
    const tokens = tokenizeForMatch(clean);
    if (tokens.length === 0) {
      if (parts.length === 0) parts.push(clean);
      return;
    }
    if (!tokens.some((t) => !seen.has(t))) return;
    if (!skipSeenWords) {
      parts.push(clean);
      for (const t of tokens) seen.add(t);
      return;
    }
    const kept: string[] = [];
    for (const word of clean.split(/\s+/)) {
      const wToks = tokenizeForMatch(word);
      if (wToks.length === 0) {
        if (kept.length > 0) kept.push(word);
        continue;
      }
      if (wToks.some((t) => !seen.has(t))) {
        kept.push(word);
        for (const t of wToks) seen.add(t);
      }
    }
    while (kept.length > 0 && tokenizeForMatch(kept[kept.length - 1]).length === 0) {
      kept.pop();
    }
    if (kept.length > 0) parts.push(kept.join(' '));
  };

  addUnique(input.nom, false);
  addUnique(input.producteur, parts.length > 0);
  addUnique(input.appellation, parts.length > 0);
  return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export function extractDomain(urlStr: string): string {
  try {
    return new URL(urlStr).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

function optimizeShopifyThumb(url: string, width = 520): string {
  if (!url) return url;
  if (url.includes('cdn.shopify.com')) {
    try {
      const u = new URL(url);
      u.searchParams.set('width', String(width));
      return u.toString();
    } catch {
      return url;
    }
  }
  return url;
}

function toTokenSet(raw: string): Set<string> {
  return new Set(
    stripAccentsLower(raw)
      .replace(/[^a-z0-9]+/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2)
  );
}

function safeUrlPath(rawUrl: string): string {
  try {
    return new URL(rawUrl).pathname;
  } catch {
    return rawUrl.split('?')[0] || '';
  }
}

function isEditDistanceOne(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let diffs = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else {
      diffs++;
      if (diffs > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else {
        i++;
        j++;
      }
    }
  }
  if (i < a.length || j < b.length) diffs++;
  return diffs === 1;
}

export function scorePhotoCandidate(
  candidate: {
    title: string;
    imageUrl: string;
    sourceUrl: string;
    width: number;
    height: number;
    exactPageBonus?: number;
  },
  input: WinePhotoQueryInput
): number {
  const domain = extractDomain(candidate.imageUrl || candidate.sourceUrl);
  const srcDomain = extractDomain(candidate.sourceUrl);
  const combinedDomain = `${domain} ${srcDomain}`;

  if (BLOCKED_HOST_TERMS.some((bad) => combinedDomain.includes(bad))) {
    return -1000;
  }

  const lowerImg = candidate.imageUrl.toLowerCase();
  if (/\.(svg|gif|heic|heif|avif)(\?|$)/i.test(lowerImg)) {
    return -500;
  }

  // Match strictly against title + clean URL paths (not random CDN query strings)
  const cleanTitle = stripAccentsLower(candidate.title || '');
  const cleanPath = stripAccentsLower(`${safeUrlPath(candidate.sourceUrl)} ${safeUrlPath(candidate.imageUrl)}`);
  const haystack = `${cleanTitle} ${cleanPath}`;
  // Never match beers or spirits for wines
  if (/\b(biere|bieres|beer|ipa|lager|stout|whisky|whiskey|bourbon|rhum|rum|vodka|tequila|gin|cognac|armagnac|calvados|cidre|cider)\b/.test(cleanTitle)) {
    return -800;
  }
  const candidateTokens = toTokenSet(
    `${(candidate.title || '').replace(/\bnuit(?=[\s\-]saint[\s\-]georges)/gi, 'nuits')} ${safeUrlPath(candidate.sourceUrl)} ${safeUrlPath(candidate.imageUrl)}`
  );
  const titleTokens = toTokenSet((candidate.title || '').replace(/\bnuit(?=[\s\-]saint[\s\-]georges)/gi, 'nuits'));
  const compactHaystack = stripAccentsLower(`${candidate.title || ''} ${srcDomain} ${safeUrlPath(candidate.sourceUrl)} ${safeUrlPath(candidate.imageUrl)}`).replace(/[^a-z0-9]/g, '');

  // Helper: exact token match (with tiny plural/1-char typo tolerance only for 5+/6+ char tokens)
  const hasToken = (tok: string): boolean => {
    if (candidateTokens.has(tok) || titleTokens.has(tok)) return true;
    if (tok.length >= 5) {
      for (const ct of candidateTokens) {
        if (ct.length >= 5) {
          if (ct === `${tok}s` || tok === `${ct}s` || (ct.startsWith(tok) && ct.length - tok.length <= 2)) {
            return true;
          }
          if (tok.length >= 6 && Math.abs(ct.length - tok.length) <= 1 && isEditDistanceOne(tok, ct)) {
            return true;
          }
        }
      }
    }
    return false;
  };

  let score = candidate.exactPageBonus ?? 0;

  // Normalize wine name tokens (strip stray trailing 1-2 digit count like "Sauternes 10")
  const cleanedNomInput = cleanPlocSearchTerm(input.nom);
  const nameTokens = tokenizeForMatch(cleanedNomInput || input.nom);
  const compactName = nameTokens.join('');
  const nameJoinedHit = compactName.length >= 6 && compactHaystack.includes(compactName);

  // Detect when wine name is itself an independent estate name (e.g. "Château Mazerat" owned by "Château Angélus",
  // or "Domaine de riveirolles" with parent "Nicolas père et fils")
  const nomLower = stripAccentsLower(input.nom || '');
  const prodLower = stripAccentsLower(input.producteur || '');
  const genericProdWords = new Set([
    'jean', 'louis', 'pierre', 'philippe', 'michel', 'paul', 'henri', 'charles', 'marie',
    'vincent', 'roger', 'francois', 'xavier', 'andre', 'mireille', 'benedicte', 'stephane',
    'thierry', 'marcel', 'laurent', 'herve', 'lucien', 'sophie', 'martin', 'nicolas',
    'bernard', 'david', 'yves', 'antoine', 'jacques', 'frederic', 'saint', 'sainte',
    'clos', 'cave', 'caves', 'maison', 'famille', 'vieux', 'vieille', 'petit', 'grand',
    'pere', 'fils', 'les', 'des', 'aux',
  ]);
  const prodTokens = tokenizeForMatch(input.producteur || '');
  const strongProdTokens = prodTokens.filter((t) => !genericProdWords.has(t));
  const checkProdTokens = strongProdTokens.length > 0 ? strongProdTokens : prodTokens;

  const isIndependentEstateName =
    /^(chateau|domaine|clos)\b/.test(nomLower) &&
    nameTokens.length >= 1 &&
    checkProdTokens.length > 0 &&
    !checkProdTokens.some((pt) => nameTokens.includes(pt)) &&
    !prodLower.includes(nomLower.replace(/^(chateau|domaine|clos)\s+(de\s+|du\s+|des\s+|la\s+|le\s+)?/, '').trim());

  // 1. Producer tokens — strictly required unless the wine itself is an independent estate name
  let matchedProd = 0;
  for (const tok of checkProdTokens) {
    if (hasToken(tok)) matchedProd++;
  }
  if (nameJoinedHit && matchedProd === 0 && compactName === prodTokens.join('')) {
    matchedProd = checkProdTokens.length;
  }
  if (checkProdTokens.length > 0 && !isIndependentEstateName) {
    if (matchedProd === 0) {
      return -250; // hard reject: wrong producer / domaine
    }
    const strongLongProd = checkProdTokens.filter((t) => t.length >= 3);
    if (strongLongProd.length > 0 && !nameJoinedHit && !strongLongProd.some((t) => hasToken(t))) {
      return -240;
    }
    // Reject wrong family/estate when producer has a specific compound surname (e.g. "Yon-Figeac" vs "Figeac", "Bouzereau" vs "Girardin")
    if (strongProdTokens.length >= 2) {
      const surnameTok = strongProdTokens[strongProdTokens.length - 1];
      if (!hasToken(surnameTok) && !nameJoinedHit) {
        return -230;
      }
      if (strongProdTokens.includes('yon') && !hasToken('yon')) {
        return -225;
      }
    }
    score += Math.round((matchedProd / checkProdTokens.length) * 45);
  } else if (isIndependentEstateName && matchedProd > 0) {
    score += 20;
  }

  // Reject conflicting first names paired with common Burgundy/Rhône family surnames
  // (e.g. "Michel Bouzereau" or "Jean-Marie Bouzereau" for "Vincent Bouzereau", "Jacques Perrin" for "Roger Perrin")
  const inputProdFirstNames = prodTokens.filter((t) => ['vincent', 'roger', 'michel', 'jacques', 'jean', 'pierre', 'philippe'].includes(t));
  const candConflictingFirsts = ['michel', 'jacques', 'philippe', 'thierry', 'hubert', 'pascal', 'alain', 'eric', 'bruno', 'denis', 'jean'];
  if (inputProdFirstNames.length > 0 && strongProdTokens.length === 1) {
    const surname = strongProdTokens[0];
    if (['bouzereau', 'perrin', 'latour', 'girardin', 'boillot', 'leclerc', 'faiveley'].includes(surname)) {
      const hasWantedFirst = inputProdFirstNames.some((fn) => hasToken(fn));
      const hasOtherFirst = candConflictingFirsts.some(
        (other) => !inputProdFirstNames.includes(other) && titleTokens.has(other) && !nameTokens.includes(other)
      );
      if (!hasWantedFirst && hasOtherFirst) {
        return -220;
      }
    }
  }

  // 2. Wine name & distinctive cuvée tokens
  const appTokensRaw = tokenizeForMatch(input.appellation || '');
  const appSet = new Set(appTokensRaw);
  const genericWineDescriptors = new Set([
    'sec', 'demi', 'doux', 'moelleux', 'brut', 'extra', 'nature', 'millesime', 'reserve',
    'vieilles', 'vignes', 'tradition', 'cuvee', 'selection', 'blanc', 'rouge', 'rose',
    'champagne', 'grand', 'premier', '1er', 'cru', 'er', 'par', 'by', 'sur',
    // Grape varieties — matching only "Riesling" or "Chardonnay" must not substitute for a missing Grand Cru/lieu-dit like "Schlossberg"
    'riesling', 'chardonnay', 'pinot', 'noir', 'gris', 'meunier', 'syrah', 'merlot',
    'cabernet', 'sauvignon', 'franc', 'grenache', 'gamay', 'chenin', 'gewurztraminer',
    'viognier', 'malbec', 'nebbiolo', 'sangiovese', 'tempranillo', 'mourvedre', 'cinsault',
    'muscat', 'semillon', 'aligote', 'melon', 'carignan', 'marsanne', 'roussanne',
  ]);
  const distinctiveNameTokens = nameTokens.filter(
    (t) => !appSet.has(t) && !genericWineDescriptors.has(t) && !checkProdTokens.includes(t) && !genericProdWords.has(t)
  );

  const effectiveNameTokens = nameTokens.filter((t) => t !== 'cuvee');
  const ratioNameTokens = effectiveNameTokens.length > 0 ? effectiveNameTokens : nameTokens;
  let matchedName = 0;
  for (const tok of ratioNameTokens) {
    if (hasToken(tok)) matchedName++;
  }
  if (nameJoinedHit) matchedName = ratioNameTokens.length;
  if (ratioNameTokens.length > 0) {
    if (matchedName === 0) return -300; // hard reject: completely different wine
    score += Math.round((matchedName / ratioNameTokens.length) * 55);
  }

  // Require matching distinctive lieu-dit / cuvée (e.g. "Rugiens", "Brune", "Blonde", "Offerus", "Schlossberg", "Haut-Lieu", "Méal", "Petite Chapelle")
  if (distinctiveNameTokens.length > 0) {
    let matchedDistinct = 0;
    for (const tok of distinctiveNameTokens) {
      if (hasToken(tok)) matchedDistinct++;
    }
    if (matchedDistinct === 0 && !nameJoinedHit) {
      return -150; // hard reject: same producer/appellation, wrong cuvée (e.g. La Mouline vs Brune et Blonde, Theo vs Schlossberg)
    }
    if (checkProdTokens.length === 0 && distinctiveNameTokens.length >= 2 && matchedDistinct < 2 && !nameJoinedHit) {
      return -140;
    }
    // Critical estate / cuvée discriminator guards
    const criticalWords = [
      'yon', 'petite', 'meal', 'sterimberg', 'pompee', 'terrasses', 'marechale',
      'chaillots', 'pertuizots', 'leone', 'marlene', 'chataigniers', 'cras',
      'georges', 'mazerat', 'jordi', 'morillon', 'socalcos', 'perrieres',
      'milieu', 'charmes', 'arcane', 'eolithe', 'gondwana', 'laurasie', 'durban',
      'riveirolles', 'billes', 'noires', 'jardin', 'papes', 'mosny', 'breuil',
      'granites', 'granits',
    ];
    for (const cw of criticalWords) {
      if (distinctiveNameTokens.includes(cw) && !hasToken(cw) && !nameJoinedHit) {
        return -175;
      }
    }
    score += Math.round((matchedDistinct / distinctiveNameTokens.length) * 35);
    if (matchedDistinct < distinctiveNameTokens.length && distinctiveNameTokens.length >= 2 && !nameJoinedHit) {
      score -= 18;
    }
  }

  // Reject sibling/satellite château when searching for the Grand Vin (e.g. "La Mission Haut-Brion" for "Haut-Brion")
  const inputFullNorm = stripAccentsLower(`${input.nom || ''} ${input.producteur || ''}`);
  if (inputFullNorm.includes('haut-brion') || inputFullNorm.includes('haut brion')) {
    if (!inputFullNorm.includes('mission') && /\bmission\b/.test(cleanTitle)) return -200;
    if (!inputFullNorm.includes('carmes') && /\bcarmes\b/.test(cleanTitle)) return -200;
    if (!inputFullNorm.includes('clarence') && /\bclarence\b/.test(cleanTitle)) return -200;
    if (!inputFullNorm.includes('bahans') && /\bbahans\b/.test(cleanTitle)) return -200;
  }
  if (inputFullNorm.includes('fleur') && inputFullNorm.includes('georges') && /\bcardinale\b/.test(cleanTitle)) {
    return -220;
  }
  if (inputFullNorm.includes('mazerat') && !hasToken('mazerat')) {
    return -220;
  }
  if (inputFullNorm.includes('la chapelle') && !inputFullNorm.includes('petite') && /\bpetite\s+chapelle\b/.test(cleanTitle)) {
    return -180;
  }
  if (inputFullNorm.includes('petite chapelle') && !/\bpetite\b/.test(haystack)) {
    return -180;
  }

  // 3. Vintage year check
  const yearsInTitle: string[] = (candidate.title || '').match(/\b(19[5-9]\d|20[0-3]\d)\b/g) || [];
  if (input.millesime) {
    const wantedYear = String(input.millesime);
    if (hasToken(wantedYear) || yearsInTitle.includes(wantedYear)) {
      score += 25;
    } else if (yearsInTitle.length > 0) {
      score -= 8; // same producer & cuvée, slightly different vintage label
    }
  }

  // 4. Appellation matching — CRITICAL when wine name equals producer (e.g. "Marthe Henry" + "Maranges",
  // "Domaine Forey" + "Nuits-Saint-Georges", "Vincent Bouzereau" + "Puligny-Montrachet").
  const genericAppNoise = new Set(['vin', 'france', 'bourgogne', 'bordeaux', 'rhone', 'loire', 'alsace', 'provence', 'vallee', 'saint', 'sainte', 'cotes', 'cote', 'medoc', 'blanc', 'rouge', 'rose', 'sec', 'demi']);
  const distinctiveAppTokens = appTokensRaw.filter((t) => !genericAppNoise.has(t));
  const requiredAppTokens = distinctiveAppTokens.length > 0 ? distinctiveAppTokens : appTokensRaw;
  let matchedApp = 0;
  for (const tok of appTokensRaw) {
    if (hasToken(tok)) matchedApp++;
  }
  const matchedRequiredApp = requiredAppTokens.filter((t) => hasToken(t)).length;

  if (requiredAppTokens.length > 0) {
    const frenchVillageAoc = /\b(maranges|pommard|santenay|meursault|chablis|puligny|chassagne|beaune|nuits|gevrey|volnay|aloxe|corton|cornas|hermitage|condrieu|gigondas|chateauneuf|morgon|vouvray|montlouis|bourgueil|sauternes|pauillac|margaux|pomerol|emilion|graves|pessac|moulis|listrac|arbois|bugey|bandol|patrimonio|corbieres|faugeres)\b/;
    const isStrictFrenchAoc = frenchVillageAoc.test(stripAccentsLower(input.appellation || ''));
    const hasGrapeMatchInName = nameTokens.some((t) => genericWineDescriptors.has(t) && hasToken(t));
    if (distinctiveNameTokens.length === 0 && matchedRequiredApp === 0) {
      if (!isStrictFrenchAoc && hasGrapeMatchInName && matchedProd > 0) {
        score -= 20;
      } else {
        return -200; // hard reject: same producer, WRONG appellation (e.g. Pommard or Santenay for Maranges!)
      }
    }
    if (distinctiveNameTokens.length === 0 && requiredAppTokens.includes('aligote') && !hasToken('aligote')) {
      return -200;
    }
    if (distinctiveNameTokens.length === 0 && requiredAppTokens.length >= 2 && matchedRequiredApp < requiredAppTokens.length) {
      // Penalize missing lieu-dit/appellation word (e.g. "Santenay Champs Claude" vs "Santenay Charmes")
      score -= (requiredAppTokens.length - matchedRequiredApp) * 50;
    }
    if (matchedApp > 0) {
      score += Math.min(36, matchedApp * 12);
    } else if (distinctiveNameTokens.length === 0) {
      score -= 30;
    }
  }

  // 5. Color sanity check (hard-reject explicit wrong color or clearly opposing grape, e.g. Chardonnay for Pinot Noir rouge)
  const wantedColor = stripAccentsLower(input.couleur || '');
  const hasRose = /\brose\b/.test(haystack);
  const hasBlanc = /\bblanc\b/.test(cleanTitle);
  const hasRouge = /\brouge\b/.test(cleanTitle);
  const hasWhiteOnlyGrape = /\b(chardonnay|sauvignon blanc|riesling|chenin|gewurztraminer|viognier|aligote|melon de bourgogne)\b/.test(cleanTitle);
  if (wantedColor === 'rose') {
    if (hasRose) score += 14;
    else if (hasBlanc || hasRouge) return -180;
    else if (distinctiveNameTokens.length === 0) return -160;
  } else if (wantedColor === 'blanc') {
    if (hasBlanc) score += 10;
    else if (hasRouge || hasRose) return -180;
  } else if (wantedColor === 'rouge') {
    if (hasRouge) score += 8;
    else if (hasBlanc || hasRose || hasWhiteOnlyGrape) return -180;
  }

  // 5b. Avoid substituting a Grand Cru / 1er Cru bottle for a generic regional wine
  const inputNorm = stripAccentsLower(`${input.nom || ''} ${input.appellation || ''}`);
  const isBordeauxStyle = /bordeaux|pauillac|margaux|saint-?julien|saint-?estephe|saint-?emilion|pomerol|pessac|graves|sauternes|medoc/.test(inputNorm);
  if (!isBordeauxStyle && !/\b(grand cru|1er cru|premier cru)\b/.test(inputNorm)) {
    const titleHasGrandOrPremier = /\b(grand cru|1er cru|premier cru)\b/.test(cleanTitle);
    if (titleHasGrandOrPremier && !/\bclasse\b/.test(cleanTitle)) {
      return -140;
    }
  }

  // 6. Prefer trusted French wine / label photography sources
  if (combinedDomain.includes('millesima')) {
    score += 24;
  } else if (combinedDomain.includes('ct-static.com') || combinedDomain.includes('cellartracker')) {
    score += 22;
  } else if (PREFERRED_WINE_DOMAINS.some((good) => combinedDomain.includes(good))) {
    score += 16;
  }

  // 7. Prefer portrait or square bottle/label framing when dimensions are known
  if (candidate.width >= 200 && candidate.height >= 250) {
    const ratio = candidate.height / Math.max(1, candidate.width);
    if (ratio >= 1.15 && ratio <= 3.4) {
      score += 12;
    } else if (ratio >= 0.85 && ratio < 1.15) {
      score += 8;
    } else if (ratio < 0.65) {
      score -= 10;
    }
  }

  // 8. Slightly penalize generic landscape vineyard/map/article/caisse images
  if (/vignoble|vineyard|\bcarte\b|\bmap\b|\blogo\b|banner|avatar|caisse bois|lot de 6|coffret|slide\d|icone|journee gourmande|actu\.fr/.test(haystack)) {
    score -= 22;
  }

  return score;
}

function isPrivateIpAddress(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(normalized)) {
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('::ffff:')) {
      return isPrivateIpAddress(normalized.slice(7));
    }
    if (/^(fc|fd|fe8|fe9|fea|feb|ff)/.test(normalized)) return true;
    return false;
  }
  return true;
}

/**
 * Validate an external URL against SSRF risks (scheme check, host check, and DNS IP resolution).
 */
export async function validateSafeExternalUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('URL d’image invalide.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Seuls les liens HTTP/HTTPS sont autorisés.');
  }

  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Hôte non autorisé.');
  }

  if (net.isIP(host)) {
    if (isPrivateIpAddress(host)) throw new Error('Adresse IP privée refusée.');
    return parsed;
  }

  const records = await dns.lookup(host, { all: true });
  if (!records || records.length === 0) {
    throw new Error('Impossible de résoudre le domaine de l’image.');
  }
  for (const rec of records) {
    if (isPrivateIpAddress(rec.address)) {
      throw new Error('Adresse IP privée refusée.');
    }
  }

  return parsed;
}

async function fetchWithSafeRedirects(rawUrl: string, maxRedirects = 2): Promise<Response> {
  let current = rawUrl;
  for (let i = 0; i <= maxRedirects; i++) {
    const safeUrl = await validateSafeExternalUrl(current);
    const res = await fetch(safeUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': SEARCH_UA,
        Accept: 'image/jpeg,image/png,image/webp,image/*;q=0.8',
        'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
      },
      signal: AbortSignal.timeout(7000),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error('Redirection vide.');
      current = new URL(location, safeUrl).toString();
      continue;
    }

    return res;
  }
  throw new Error('Trop de redirections.');
}

/**
 * Safely download a remote image (JPG/PNG/WEBP <= 1.8 MB) and convert it into a local base64 data URL.
 */
export async function downloadSafeImageAsDataUrl(rawUrl: string): Promise<{
  dataUrl: string;
  mimeType: string;
  byteLength: number;
  domain: string;
}> {
  const optimizedUrl = optimizeShopifyThumb(rawUrl, 520);
  const res = await fetchWithSafeRedirects(optimizedUrl);
  if (!res.ok) {
    throw new Error(`Image inaccessible (HTTP ${res.status}).`);
  }

  const rawContentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const mimeType = rawContentType === 'image/jpg' ? 'image/jpeg' : rawContentType;
  if (!ALLOWED_IMAGE_MIME.has(mimeType)) {
    throw new Error(`Format d’image non pris en charge (${rawContentType || 'inconnu'}).`);
  }

  const contentLength = Number(res.headers.get('content-length') || 0);
  if (contentLength > MAX_IMAGE_BYTES) {
    throw new Error('Image trop volumineuse.');
  }

  const reader = res.body?.getReader();
  if (!reader) {
    throw new Error('Corps de réponse vide.');
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > MAX_IMAGE_BYTES) {
      await reader.cancel().catch(() => {});
      throw new Error('Image trop volumineuse.');
    }
    chunks.push(value);
  }

  if (total < MIN_IMAGE_BYTES) {
    throw new Error('Image trop petite.');
  }

  const buffer = Buffer.concat(chunks, total);
  const dataUrl = `data:${mimeType};base64,${buffer.toString('base64')}`;
  return {
    dataUrl,
    mimeType,
    byteLength: total,
    domain: extractDomain(rawUrl),
  };
}

/**
 * 1. Check Millésima official product pages directly for exact bottle cutouts (h1000px PNG).
 * Checks both wine name and producer slugs (e.g. chateau-de-beaucastel-2020.html).
 */
async function searchMillesimaDirect(input: WinePhotoQueryInput): Promise<WinePhotoCandidate[]> {
  const slugName = slugifyWineName(input.nom);
  const slugProd = slugifyWineName(input.producteur || '');
  if ((!slugName || slugName.length < 4) && (!slugProd || slugProd.length < 4)) return [];

  const slugCandidates = new Set<string>();
  const year = input.millesime && input.millesime >= 1950 && input.millesime <= 2035 ? input.millesime : null;
  const compactSlug = slugName.replace(/-/g, '');
  if (year) {
    if (slugName) slugCandidates.add(`${slugName}-${year}`);
    if (slugProd && slugProd !== slugName) slugCandidates.add(`${slugProd}-${year}`);
    if (slugProd && slugName && !slugName.includes(slugProd)) {
      slugCandidates.add(`${slugProd}-${slugName}-${year}`);
    }
    if (compactSlug && compactSlug !== slugName && compactSlug.length >= 6) {
      slugCandidates.add(`chateau-${compactSlug}-${year}`);
      slugCandidates.add(`${compactSlug}-${year}`);
    }
  }
  if (slugName) slugCandidates.add(slugName);
  if (slugProd && slugProd !== slugName) slugCandidates.add(slugProd);

  const checks = Array.from(slugCandidates)
    .slice(0, 6)
    .map(async (slug): Promise<WinePhotoCandidate | null> => {
      const pageUrl = `https://www.millesima.fr/${slug}.html`;
      try {
        const r = await fetch(pageUrl, {
          headers: { 'User-Agent': SEARCH_UA, 'Accept-Language': 'fr-FR,fr;q=0.9' },
          signal: AbortSignal.timeout(4500),
        });
        if (!r.ok) return null;
        const html = await r.text();
        const og = (html.match(/property=["']og:image["'][^>]*content=["']([^"']+)["']/i) || [])[1];
        if (!og || og.includes('logo') || og.includes('default')) return null;
        const rawTitle = (html.match(/<title[^>]*>([^<]+)<\/title>/i) || [])[1] || input.nom;
        const title = decodeHtmlEntities(rawTitle).replace(/\s*\|\s*Millésima.*$/i, '').trim();

        const score = scorePhotoCandidate(
          {
            title,
            imageUrl: og,
            sourceUrl: pageUrl,
            width: 600,
            height: 1000,
            exactPageBonus: 35,
          },
          input
        );
        if (score < 45) return null;
        return {
          title,
          sourceUrl: pageUrl,
          imageUrl: og,
          thumbnailUrl: og,
          width: 600,
          height: 1000,
          domain: 'millesima.fr',
          score,
        };
      } catch {
        return null;
      }
    });

  const settled = await Promise.allSettled(checks);
  const hits: WinePhotoCandidate[] = [];
  for (const s of settled) {
    if (s.status === 'fulfilled' && s.value) hits.push(s.value);
  }
  hits.sort((a, b) => b.score - a.score);
  return hits;
}

/**
 * 2. Search Comptoir des Millésimes (PrestaShop fine-wine archive, zero CAPTCHA, zero Shopify 429).
 */
async function searchComptoirDesMillesimes(
  query: string,
  input: WinePhotoQueryInput
): Promise<WinePhotoCandidate[]> {
  try {
    const url = `https://www.comptoirdesmillesimes.com/recherche?controller=search&s=${encodeURIComponent(query)}`;
    const r = await fetch(url, {
      headers: { 'User-Agent': SEARCH_UA, 'Accept-Language': 'fr-FR,fr;q=0.9' },
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) return [];
    const html = await r.text();
    const re = /<img[^>]+src=["'](https:\/\/www\.comptoirdesmillesimes\.com\/(\d+)-(?:medium_default|home_default|large_default)\/([^"']+\.(?:jpg|jpeg|png|webp)))["'][^>]*alt=["']([^"']*)["']/gi;
    const out: WinePhotoCandidate[] = [];
    for (const m of html.matchAll(re)) {
      const thumbUrl = m[1];
      const id = m[2];
      const filename = m[3];
      const alt = decodeHtmlEntities(m[4]);
      const largeUrl = `https://www.comptoirdesmillesimes.com/${id}-large_default/${filename}`;
      const slugTitle = filename.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ');
      const title = alt || slugTitle;
      const sourceUrl = `https://www.comptoirdesmillesimes.com/recherche?controller=search&s=${encodeURIComponent(query)}`;
      const score = scorePhotoCandidate(
        {
          title: `${title} ${slugTitle}`,
          imageUrl: largeUrl,
          sourceUrl: largeUrl,
          width: 450,
          height: 600,
        },
        input
      );
      if (score < 20) continue;
      out.push({
        title,
        sourceUrl,
        imageUrl: largeUrl,
        thumbnailUrl: thumbUrl,
        width: 450,
        height: 600,
        domain: 'comptoirdesmillesimes.com',
        score,
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * 3. Search Château.net (Magento French merchant, crisp PNG bottle cutouts with rich slug metadata).
 */
async function searchChateaunet(
  query: string,
  input: WinePhotoQueryInput
): Promise<WinePhotoCandidate[]> {
  try {
    const url = `https://www.chateaunet.com/catalogsearch/result/?q=${encodeURIComponent(query)}`;
    const r = await fetch(url, {
      headers: { 'User-Agent': SEARCH_UA, 'Accept-Language': 'fr-FR,fr;q=0.9' },
      signal: AbortSignal.timeout(6500),
    });
    if (!r.ok) return [];
    const html = await r.text();
    const re = /<a[^>]+href=["'](https:\/\/www\.chateaunet\.com\/[^"']+)["'][^>]*category-product-card__image-link[^>]*>[\s\S]{0,1200}?<img[^>]+src=["'](https:\/\/www\.chateaunet\.com\/media\/catalog\/product\/[^"']+)["'][^>]*alt=["']([^"']*)["']/gi;
    const out: WinePhotoCandidate[] = [];
    for (const m of html.matchAll(re)) {
      const sourceUrl = m[1];
      const imageUrl = m[2];
      const alt = decodeHtmlEntities(m[3]);
      let slugPart = '';
      try {
        slugPart = new URL(sourceUrl).pathname.replace(/^\/+|\/+$/g, '').replace(/-\d+-/, ' ');
      } catch {
        slugPart = '';
      }
      const slugReadable = slugPart.replace(/[-_]+/g, ' ').replace(/\b075\b|\b037\b|\b150\b/g, '').trim();
      const vintageMatch = slugReadable.match(/\b(19[5-9]\d|20[0-3]\d)\b/);
      const displayTitle =
        alt && vintageMatch && !alt.includes(vintageMatch[1])
          ? `${alt} ${vintageMatch[1]}`
          : alt || slugReadable;

      const score = scorePhotoCandidate(
        {
          title: `${displayTitle} ${slugReadable}`,
          imageUrl,
          sourceUrl,
          width: 240,
          height: 388,
        },
        input
      );
      if (score < 20) continue;
      out.push({
        title: displayTitle,
        sourceUrl,
        imageUrl,
        thumbnailUrl: imageUrl,
        width: 240,
        height: 388,
        domain: 'chateaunet.com',
        score,
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * 3b. Search Caves Carrière (huge French regional & fine-wine PrestaShop catalog, crisp 45KB large_default JPEGs).
 */
async function searchCavesCarriere(
  query: string,
  input: WinePhotoQueryInput
): Promise<WinePhotoCandidate[]> {
  try {
    const url = `https://www.caves-carriere.fr/recherche?controller=search&s=${encodeURIComponent(query)}`;
    const r = await fetch(url, {
      headers: { 'User-Agent': SEARCH_UA, 'Accept-Language': 'fr-FR,fr;q=0.9' },
      signal: AbortSignal.timeout(6500),
    });
    if (!r.ok) return [];
    const html = await r.text();
    const re = /<img[^>]+(?:data-src|src)=["'](https:\/\/www\.caves-carriere\.fr\/(\d+)-(?:default_md|default_lg|default_xl|medium_default|home_default|large_default)\/([^"']+\.(?:jpg|jpeg|png|webp)))["'][^>]*alt=["']([^"']*)["']/gi;
    const out: WinePhotoCandidate[] = [];
    for (const m of html.matchAll(re)) {
      const thumbUrl = m[1];
      const id = m[2];
      const filename = m[3];
      const alt = decodeHtmlEntities(m[4]);
      const largeUrl = `https://www.caves-carriere.fr/${id}-large_default/${filename}`;
      const slugTitle = filename.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ');
      const title = alt || slugTitle;
      const score = scorePhotoCandidate(
        {
          title: `${title} ${slugTitle}`,
          imageUrl: largeUrl,
          sourceUrl: url,
          width: 450,
          height: 600,
        },
        input
      );
      if (score < 20) continue;
      out.push({
        title,
        sourceUrl: url,
        imageUrl: largeUrl,
        thumbnailUrl: thumbUrl,
        width: 450,
        height: 600,
        domain: 'caves-carriere.fr',
        score,
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * 4. Search Vin Malin (PrestaShop everyday & fine French wines, HTTP 200).
 */
async function searchVinMalin(
  query: string,
  input: WinePhotoQueryInput
): Promise<WinePhotoCandidate[]> {
  try {
    const url = `https://www.vin-malin.fr/recherche?controller=search&s=${encodeURIComponent(query)}`;
    const r = await fetch(url, {
      headers: { 'User-Agent': SEARCH_UA, 'Accept-Language': 'fr-FR,fr;q=0.9' },
      signal: AbortSignal.timeout(5500),
    });
    if (!r.ok) return [];
    const html = await r.text();
    const re = /<img[^>]+src=["'](https:\/\/www\.vin-malin\.fr\/(\d+)-(?:home_default|medium_default|large_default)\/([^"']+\.(?:jpg|jpeg|png|webp)))["'][^>]*alt=["']([^"']*)["']/gi;
    const out: WinePhotoCandidate[] = [];
    for (const m of html.matchAll(re)) {
      const thumbUrl = m[1];
      const id = m[2];
      const filename = m[3];
      const alt = decodeHtmlEntities(m[4]).replace(/\s*\|\s*Vin\s*Malin.*$/i, '').trim();
      const largeUrl = `https://www.vin-malin.fr/${id}-large_default/${filename}`;
      const slugTitle = filename.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ');
      const title = alt || slugTitle;
      const score = scorePhotoCandidate(
        {
          title: `${title} ${slugTitle}`,
          imageUrl: largeUrl,
          sourceUrl: largeUrl,
          width: 450,
          height: 600,
        },
        input
      );
      if (score < 20) continue;
      out.push({
        title,
        sourceUrl: url,
        imageUrl: largeUrl,
        thumbnailUrl: thumbUrl,
        width: 450,
        height: 600,
        domain: 'vin-malin.fr',
        score,
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * 5. Search verified French Shopify cavistes (gracefully cools down any host that returns HTTP 429).
 */
async function searchShopifyCaviste(
  baseUrl: string,
  query: string,
  input: WinePhotoQueryInput
): Promise<WinePhotoCandidate[]> {
  const domain = extractDomain(baseUrl);
  const cooldownUntil = SHOPIFY_HOST_COOLDOWN_UNTIL.get(domain) || 0;
  if (cooldownUntil > Date.now()) return [];

  try {
    const apiUrl = `${baseUrl}/search/suggest.json?q=${encodeURIComponent(query)}&resources[type]=product&resources[limit]=6`;
    const r = await fetch(apiUrl, {
      headers: {
        'User-Agent': SEARCH_UA,
        Accept: 'application/json',
        'Accept-Language': 'fr-FR,fr;q=0.9',
      },
      signal: AbortSignal.timeout(4500),
    });
    if (r.status === 429) {
      SHOPIFY_HOST_COOLDOWN_UNTIL.set(domain, Date.now() + 30_000);
      return [];
    }
    if (!r.ok) return [];
    const ct = r.headers.get('content-type') || '';
    if (!ct.includes('json')) return [];
    const data = (await r.json()) as {
      resources?: {
        results?: {
          products?: Array<{
            title?: string;
            url?: string;
            image?: string | null;
          }>;
        };
      };
    };

    const out: WinePhotoCandidate[] = [];
    for (const p of data.resources?.results?.products ?? []) {
      const rawImg = typeof p.image === 'string' ? p.image.trim() : '';
      if (!rawImg || /no-image|placeholder|default/i.test(rawImg)) continue;
      const imageUrl = rawImg.startsWith('//') ? `https:${rawImg}` : rawImg;
      const thumb = optimizeShopifyThumb(imageUrl, 420);
      const sourceUrl = p.url ? (p.url.startsWith('http') ? p.url : `${baseUrl}${p.url}`) : baseUrl;
      const title = String(p.title || '').trim();
      const score = scorePhotoCandidate(
        {
          title,
          imageUrl,
          sourceUrl,
          width: 0,
          height: 0,
        },
        input
      );
      if (score < 20) continue;

      out.push({
        title,
        sourceUrl,
        imageUrl,
        thumbnailUrl: thumb,
        width: 0,
        height: 0,
        domain,
        score,
      });
    }
    return out;
  } catch {
    return [];
  }
}

const WEB_SKIP_DOMAINS = [
  'vivino.com',
  'wine-searcher.com',
  'viniou.fr',
  'decanter.com',
  'wein.plus',
  'lefigaro.fr',
  'cellartracker.com',
  'facebook.com',
  'instagram.com',
  'youtube.com',
  'twitter.com',
  'x.com',
  'linkedin.com',
  'wikipedia.org',
  'reddit.com',
  'tiktok.com',
  'tripadvisor',
  'barnebys',
];

const NON_BOTTLE_IMG_REGEX =
  /(?:^|\/|[_-])(logo|favicon|social[-_]?share|opengraph|og[-_]?image|default|placeholder|avatar|sprite|banner|icon|loader|cropped-logo|header|footer|share[-_]?img|no[-_]?image|blank)(?:[._\-/]|$|\?)/i;

/**
 * Fetch up to 10 organic web results from DuckDuckGo HTML endpoint
 * (serialized with gentle spacing to avoid throttling).
 */
async function fetchDuckDuckGoHtmlResults(
  query: string
): Promise<Array<{ url: string; title: string }>> {
  if (!query || query.trim().length < 3) return [];
  if (Date.now() < ddgCooldownUntil) return [];

  const task = async (): Promise<Array<{ url: string; title: string }>> => {
    if (Date.now() < ddgCooldownUntil) return [];
    const elapsed = Date.now() - ddgLastRequestAt;
    if (elapsed < DDG_MIN_INTERVAL_MS) {
      await new Promise((resolve) => setTimeout(resolve, DDG_MIN_INTERVAL_MS - elapsed));
    }
    ddgLastRequestAt = Date.now();

    try {
      const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
      const r = await fetch(searchUrl, {
        headers: {
          'User-Agent': SEARCH_UA,
          'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
        },
        signal: AbortSignal.timeout(6000),
      });
      if (r.status !== 200) {
        if (r.status === 403 || r.status === 429 || r.status === 202) {
          ddgCooldownUntil = Date.now() + 20_000;
        }
        return [];
      }
      const html = await r.text();
      if (/anomaly-modal|please complete the following challenge/i.test(html)) {
        ddgCooldownUntil = Date.now() + 25_000;
        return [];
      }

      const out: Array<{ url: string; title: string }> = [];
      const seen = new Set<string>();
      const re = /class=["']result__a["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
      for (const m of html.matchAll(re)) {
        let targetUrl = decodeHtmlEntities(m[1]);
        const uddg = targetUrl.match(/[?&]uddg=([^&]+)/i);
        if (uddg) {
          try {
            targetUrl = decodeURIComponent(uddg[1]);
          } catch {
            continue;
          }
        }
        if (targetUrl.startsWith('//')) targetUrl = `https:${targetUrl}`;
        if (!/^https?:\/\//i.test(targetUrl)) continue;
        if (seen.has(targetUrl)) continue;
        seen.add(targetUrl);

        const title = decodeHtmlEntities(m[2].replace(/<[^>]+>/g, ' '));
        out.push({ url: targetUrl, title });
        if (out.length >= 10) break;
      }
      return out;
    } catch {
      return [];
    }
  };

  const resultPromise = ddgQueue.then(task, task);
  ddgQueue = resultPromise.catch(() => []);
  return resultPromise;
}

async function fetchSafeHtmlPage(rawUrl: string, maxRedirects = 2): Promise<{ html: string; finalUrl: string } | null> {
  let current = rawUrl;
  for (let i = 0; i <= maxRedirects; i++) {
    let safeUrl: URL;
    try {
      safeUrl = await validateSafeExternalUrl(current);
    } catch {
      return null;
    }
    try {
      const res = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        headers: {
          'User-Agent': SEARCH_UA,
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
          'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
        },
        signal: AbortSignal.timeout(4500),
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) return null;
        current = new URL(location, safeUrl).toString();
        continue;
      }
      if (!res.ok) return null;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct && !ct.includes('html') && !ct.includes('xml')) return null;
      const html = await res.text();
      if (!html || html.length < 300) return null;
      if (/just a moment\.\.\.|human verification|cf-browser-verification|captcha/i.test(html.slice(0, 2500))) {
        return null;
      }
      return { html, finalUrl: safeUrl.toString() };
    } catch {
      return null;
    }
  }
  return null;
}

function extractImageCandidatesFromHtml(
  html: string,
  pageUrl: string,
  fallbackTitle: string,
  input: WinePhotoQueryInput
): WinePhotoCandidate[] {
  const domain = extractDomain(pageUrl);
  const rawTitle =
    (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] ||
    (html.match(/property=["']og:title["'][^>]*content=["']([^"']+)["']/i) || [])[1] ||
    fallbackTitle;
  const pageTitle = decodeHtmlEntities(rawTitle.replace(/\s+/g, ' ')).trim() || fallbackTitle;
  const mergedTitle =
    fallbackTitle && !stripAccentsLower(pageTitle).includes(stripAccentsLower(fallbackTitle.slice(0, 20)))
      ? `${pageTitle} ${fallbackTitle}`
      : pageTitle;

  const imgUrls: string[] = [];
  const pushImg = (raw: string | undefined) => {
    if (!raw) return;
    const cleaned = decodeHtmlEntities(raw).trim();
    if (!cleaned || cleaned.startsWith('data:')) return;
    let abs: string;
    try {
      abs = new URL(cleaned, pageUrl).toString();
    } catch {
      return;
    }
    if (!/^https?:\/\//i.test(abs)) return;
    if (NON_BOTTLE_IMG_REGEX.test(safeUrlPath(abs))) return;
    if (/\.(svg|gif|heic|heif|avif)(\?|$)/i.test(abs.toLowerCase())) return;
    if (!imgUrls.includes(abs)) imgUrls.push(abs);
  };

  // 1. OpenGraph & Twitter meta images
  for (const m of html.matchAll(
    /<meta[^>]+(?:property|name)=["'](?:og:image(?::secure_url)?|twitter:image(?::src)?)["'][^>]+content=["']([^"']+)["']/gi
  )) {
    pushImg(m[1]);
  }
  for (const m of html.matchAll(
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image(?::secure_url)?|twitter:image(?::src)?)["']/gi
  )) {
    pushImg(m[1]);
  }

  // 2. JSON-LD Product/Wine image fields
  for (const lm of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    const jsonText = lm[1];
    if (!/product|wine|offer/i.test(jsonText)) continue;
    for (const im of jsonText.matchAll(/"image"\s*:\s*(?:\[\s*)?"(https?:\/\/[^"]+)"/gi)) {
      pushImg(im[1]);
    }
  }

  // 3. Upgrade idealwine small thumbnails to crisp medium variant
  const normalizedImgs = imgUrls.slice(0, 3).map((u) =>
    u.includes('idealwine.com/media/cache/product_variant_medium_small/')
      ? u.replace('/product_variant_medium_small/', '/product_variant_medium/')
      : u
  );

  const isIdealwineLot =
    domain.includes('idealwine') && /\/(?:acheter-vin|buy-a-wine)\//i.test(pageUrl);

  const out: WinePhotoCandidate[] = [];
  for (const imageUrl of normalizedImgs) {
    const score = scorePhotoCandidate(
      {
        title: mergedTitle,
        imageUrl,
        sourceUrl: pageUrl,
        width: 0,
        height: 0,
        exactPageBonus: isIdealwineLot ? 12 : 0,
      },
      input
    );
    if (score < 45) continue;
    out.push({
      title: pageTitle.slice(0, 120),
      sourceUrl: pageUrl,
      imageUrl,
      thumbnailUrl: optimizeShopifyThumb(imageUrl, 480),
      width: 0,
      height: 0,
      domain,
      score,
    });
  }
  return out;
}

async function searchDuckDuckGoFallback(input: WinePhotoQueryInput): Promise<WinePhotoCandidate[]> {
  const caviste = buildCavisteQuery(input);
  const year =
    input.millesime && input.millesime >= 1900 && input.millesime <= 2035 ? String(input.millesime) : '';
  const firstQuery = [caviste, year].filter(Boolean).join(' ').trim();
  if (!firstQuery) return [];

  const runPass = async (query: string): Promise<WinePhotoCandidate[]> => {
    const results = await fetchDuckDuckGoHtmlResults(query);
    if (results.length === 0) return [];

    // Pre-filter: skip known bot-walled / non-wine domains and obviously unrelated pages
    const candidatesToFetch = results
      .filter((item) => {
        const dom = extractDomain(item.url);
        if (!dom) return false;
        if (BLOCKED_HOST_TERMS.some((bad) => dom.includes(bad))) return false;
        if (WEB_SKIP_DOMAINS.some((skip) => dom.includes(skip))) return false;
        const quickHaystack = stripAccentsLower(`${item.title} ${dom} ${safeUrlPath(item.url)}`).replace(
          /[^a-z0-9]/g,
          ''
        );
        const coreTokens = tokenizeForMatch(input.producteur || input.nom);
        const compactCore = coreTokens.join('');
        if (compactCore.length >= 6 && quickHaystack.includes(compactCore)) return true;
        return coreTokens.some((t) => t.length >= 4 && quickHaystack.includes(t));
      })
      .slice(0, 8);

    const settled = await Promise.allSettled(
      candidatesToFetch.map(async (item) => {
        const page = await fetchSafeHtmlPage(item.url);
        if (!page) return [];
        return extractImageCandidatesFromHtml(page.html, page.finalUrl, item.title, input);
      })
    );
    const found: WinePhotoCandidate[] = [];
    for (const s of settled) {
      if (s.status === 'fulfilled') found.push(...s.value);
    }
    return found;
  };

  const firstHits = await runPass(firstQuery);
  if (firstHits.filter((c) => c.score >= 62).length >= 2 || !year) {
    return firstHits;
  }

  // Broader retry without vintage year if first pass returned fewer than 2 strong hits
  const broaderHits = await runPass(caviste);
  return [...firstHits, ...broaderHits];
}

const OFFICIAL_SUBPAGE_RE =
  /(millesime|nos[-_]?vins|les[-_]?vins|notre[-_]?vin|la[-_]?gamme|cuvee|boutique|wines?|shop|range|catalogue)/i;

const OFFICIAL_SKIP_IMG_RE =
  /(logo|icone|icon|flag|sprite|slide\d|facebook|tripadvisor|instagram|twitter|avatar|banner|header|footer|vigneron|famille|portrait|equipe|carte|map|pdf|loader|btn|button|arrow|background|bg[-_])/i;

function buildOfficialDomaineCandidates(input: WinePhotoQueryInput): string[] {
  const baseRaw = cleanPlocSearchTerm(input.producteur || input.nom);
  const slug = slugifyWineName(baseRaw);
  const compact = slug.replace(/-/g, '');
  if (!compact || compact.length < 5 || compact.length > 36) return [];

  const urls = new Set<string>();
  const alreadyHasPrefix = /^(chateau|domaine|maison|clos)-/.test(slug);
  const normRegion = stripAccentsLower(`${input.region || ''} ${input.appellation || ''} ${input.nom || ''}`);
  const isBordeaux = /bordeaux|emilion|pauillac|margaux|pomerol|medoc|graves|pessac|sauternes|julien|estephe/.test(normRegion);

  if (alreadyHasPrefix) {
    urls.add(`https://${compact}.com/`);
    urls.add(`https://${compact}.fr/`);
    urls.add(`https://${slug}.com/`);
    urls.add(`https://${slug}.fr/`);
  } else if (isBordeaux) {
    urls.add(`https://chateau${compact}.com/`);
    urls.add(`https://chateau-${slug}.com/`);
    urls.add(`https://chateau${compact}.fr/`);
    urls.add(`https://www.${compact}.com/`);
    urls.add(`https://domaine-${slug}.fr/`);
    urls.add(`https://${compact}.fr/`);
  } else {
    urls.add(`https://domaine-${slug}.fr/`);
    urls.add(`https://domaine${compact}.com/`);
    urls.add(`https://${compact}.fr/`);
    urls.add(`https://${compact}.com/`);
    urls.add(`https://chateau${compact}.com/`);
    urls.add(`https://domaine${compact}.fr/`);
  }

  return Array.from(urls).slice(0, 6);
}

function extractOfficialWineImages(
  html: string,
  pageUrl: string,
  input: WinePhotoQueryInput
): WinePhotoCandidate[] {
  const domain = extractDomain(pageUrl);
  const rawTitle = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || input.nom;
  const pageTitle = decodeHtmlEntities(rawTitle.replace(/\s+/g, ' ')).trim() || input.nom;
  const compactNom = tokenizeForMatch(input.nom).join('');
  const compactProd = tokenizeForMatch(input.producteur || '').join('');
  const wantedCore = compactNom || compactProd;

  const out: WinePhotoCandidate[] = [];
  const seen = new Set<string>();

  const imgRe = /<img[^>]+(?:data-src|src)=["']([^"']+?\.(?:jpg|jpeg|png|webp)(?:\?[^"']*)?)["'][^>]*>/gi;
  for (const m of html.matchAll(imgRe)) {
    const tag = m[0];
    const rawSrc = decodeHtmlEntities(m[1]).trim();
    if (!rawSrc || rawSrc.startsWith('data:')) continue;
    let abs: string;
    try {
      abs = new URL(rawSrc, pageUrl).toString();
    } catch {
      continue;
    }
    if (!/^https?:\/\//i.test(abs) || seen.has(abs)) continue;
    const pathLower = stripAccentsLower(safeUrlPath(abs));
    if (OFFICIAL_SKIP_IMG_RE.test(pathLower)) continue;

    const altMatch = tag.match(/alt="([^"]*)"/i) || tag.match(/alt='([^']*)'/i);
    const alt = decodeHtmlEntities(altMatch?.[1] || '').trim();
    const filename = pathLower.split('/').pop()?.replace(/\.[a-z0-9]+$/i, '') || '';
    const compactFilename = filename.replace(/[^a-z0-9]/g, '');

    const matchesBottle =
      (wantedCore.length >= 5 && compactFilename.includes(wantedCore)) ||
      /bouteille|bottle|etiquette|cuvee/.test(pathLower) ||
      /bouteille|bottle|etiquette/.test(stripAccentsLower(alt));

    if (!matchesBottle) continue;

    const wantedLower = stripAccentsLower(input.nom || '');
    const isSecondWineMismatch =
      /(cypres|second[-_]?vin|pavillon|dame[-_]?de|fief|echo[-_]?de|alter[-_]?ego)/.test(filename) &&
      !/(cypres|second|pavillon|dame|fief|echo|alter)/.test(wantedLower);

    const combinedTitle = [pageTitle, alt, filename.replace(/[-_]+/g, ' ')].filter(Boolean).join(' ');
    const score = scorePhotoCandidate(
      {
        title: combinedTitle,
        imageUrl: abs,
        sourceUrl: pageUrl,
        width: 0,
        height: 0,
        exactPageBonus:
          (wantedCore.length >= 5 && compactFilename.includes(wantedCore) ? 18 : 6) -
          (isSecondWineMismatch ? 20 : 0),
      },
      input
    );
    if (score < 55) continue;
    seen.add(abs);
    const displayTitle =
      alt && alt.length >= 6 && !/^(chateau|domaine)\s+[a-z]$/i.test(alt)
        ? alt
        : pageTitle.slice(0, 120);
    out.push({
      title: displayTitle,
      sourceUrl: pageUrl,
      imageUrl: abs,
      thumbnailUrl: abs,
      width: 0,
      height: 0,
      domain,
      score,
    });
  }

  return out;
}

/**
 * Check plausible official château/domaine websites directly (SSRF-safe)
 * and crawl up to 3 wine/millésime subpages when merchant catalogs lack a small producer.
 */
async function searchOfficialDomaineWebsite(
  input: WinePhotoQueryInput
): Promise<WinePhotoCandidate[]> {
  const candidates = buildOfficialDomaineCandidates(input);
  if (candidates.length === 0) return [];

  const compactNom = tokenizeForMatch(input.nom).join('');
  const homeChecks = await Promise.allSettled(
    candidates.map(async (url) => {
      const page = await fetchSafeHtmlPage(url, 2);
      if (!page) return null;
      const lowerText = stripAccentsLower(page.html.slice(0, 40_000));
      const isWineSite = /\b(vin|vins|wine|wines|chateau|domaine|vignoble|millesime|millesimes|bordeaux|bourgogne|saint-emilion|bouteille|cuvee|aoc|aop|appellation)\b/.test(
        lowerText
      );
      if (!isWineSite) return null;
      return page;
    })
  );

  const validHomepages: Array<{ html: string; finalUrl: string }> = [];
  const seenOrigins = new Set<string>();
  for (const res of homeChecks) {
    if (res.status !== 'fulfilled' || !res.value) continue;
    try {
      const origin = new URL(res.value.finalUrl).origin;
      if (seenOrigins.has(origin)) continue;
      seenOrigins.add(origin);
      validHomepages.push(res.value);
    } catch {
      // ignore invalid origin
    }
  }
  if (validHomepages.length === 0) return [];

  const results: WinePhotoCandidate[] = [];
  const subpageUrls: string[] = [];

  for (const home of validHomepages.slice(0, 2)) {
    results.push(...extractOfficialWineImages(home.html, home.finalUrl, input));

    const homeOrigin = new URL(home.finalUrl).origin;
    const links: Array<{ url: string; priority: number }> = [];
    const seenLinks = new Set<string>([home.finalUrl]);

    for (const m of home.html.matchAll(/<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]{0,160}?)<\/a>/gi)) {
      const rawHref = decodeHtmlEntities(m[1]).trim();
      if (!rawHref || /^(mailto:|tel:|javascript:)/i.test(rawHref)) continue;
      let abs: string;
      try {
        abs = new URL(rawHref, home.finalUrl).toString();
      } catch {
        continue;
      }
      if (!abs.startsWith(homeOrigin) || seenLinks.has(abs)) continue;
      if (/\.(jpg|jpeg|png|webp|gif|svg|pdf|css|js)$/i.test(safeUrlPath(abs))) continue;
      seenLinks.add(abs);

      const label = stripAccentsLower(m[2].replace(/<[^>]+>/g, ' '));
      const pathLower = stripAccentsLower(safeUrlPath(abs));
      const combined = `${pathLower} ${label}`;
      if (!OFFICIAL_SUBPAGE_RE.test(combined) && !(compactNom.length >= 5 && combined.includes(compactNom))) {
        continue;
      }
      let priority = 1;
      if (compactNom.length >= 5 && combined.includes(compactNom)) priority += 3;
      if (/millesime|vin|wine|cuvee/.test(combined)) priority += 2;
      if (/eng|en[-_/]/.test(pathLower)) priority -= 2;
      links.push({ url: abs, priority });
    }

    links.sort((a, b) => b.priority - a.priority);
    for (const l of links.slice(0, 3)) {
      if (!subpageUrls.includes(l.url)) subpageUrls.push(l.url);
    }
  }

  if (subpageUrls.length > 0) {
    const subSettled = await Promise.allSettled(
      subpageUrls.slice(0, 4).map(async (u) => {
        const sub = await fetchSafeHtmlPage(u, 2);
        if (!sub) return [];
        return [
          ...extractOfficialWineImages(sub.html, sub.finalUrl, input),
          ...extractImageCandidatesFromHtml(sub.html, sub.finalUrl, input.nom, input),
        ];
      })
    );
    for (const s of subSettled) {
      if (s.status === 'fulfilled') results.push(...s.value);
    }
  }

  return results;
}

const BING_SKIP_PAGE_DOMAINS = [
  'facebook.com',
  'instagram.com',
  'youtube.com',
  'twitter.com',
  'x.com',
  'linkedin.com',
  'wikipedia.org',
  'reddit.com',
  'tiktok.com',
  'tripadvisor',
  'actu.fr',
];

async function fetchBingImagesAsync(query: string): Promise<
  Array<{
    title: string;
    imageUrl: string;
    thumbnailUrl: string;
    sourceUrl: string;
    width: number;
    height: number;
  }>
> {
  const cleaned = query.trim();
  if (cleaned.length < 3 || Date.now() < bingCooldownUntil) return [];

  const task = async () => {
    if (Date.now() < bingCooldownUntil) return [];
    const elapsed = Date.now() - bingLastRequestAt;
    if (elapsed < BING_MIN_INTERVAL_MS) {
      await new Promise((resolve) => setTimeout(resolve, BING_MIN_INTERVAL_MS - elapsed));
    }
    bingLastRequestAt = Date.now();

    try {
      const url = `https://www.bing.com/images/async?q=${encodeURIComponent(cleaned)}&first=0&count=14&mmasync=1`;
      const r = await fetch(url, {
        headers: {
          'User-Agent': SEARCH_UA,
          'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
        },
        signal: AbortSignal.timeout(6500),
      });
      if (r.status === 429 || r.status === 403) {
        bingCooldownUntil = Date.now() + 15_000;
        return [];
      }
      if (!r.ok) return [];
      const html = await r.text();
      if (!html || /captcha|anomaly/i.test(html.slice(0, 2000))) return [];

      const items: Array<{
        title: string;
        imageUrl: string;
        thumbnailUrl: string;
        sourceUrl: string;
        width: number;
        height: number;
      }> = [];

      const anchorRe = /<a\b[^>]*class=["'][^"']*iusc[^"']*["'][^>]*>/gi;
      for (const am of html.matchAll(anchorRe)) {
        const tag = am[0];
        const mAttr = tag.match(/\bm="([^"]+)"/i) || tag.match(/\bm='([^']+)'/i);
        if (!mAttr) continue;
        let payload: { t?: string; murl?: string; turl?: string; purl?: string; desc?: string };
        try {
          payload = JSON.parse(decodeHtmlEntities(mAttr[1]));
        } catch {
          continue;
        }
        const imageUrl = (payload.murl || '').trim();
        const thumbnailUrl = (payload.turl || imageUrl).trim();
        const sourceUrl = (payload.purl || imageUrl).trim();
        const title = decodeHtmlEntities(payload.t || payload.desc || '').trim();
        if (!/^https?:\/\//i.test(imageUrl)) continue;

        const wMatch = tag.match(/expw=(\d+)/i);
        const hMatch = tag.match(/exph=(\d+)/i);
        items.push({
          title,
          imageUrl,
          thumbnailUrl: /^https?:\/\//i.test(thumbnailUrl) ? thumbnailUrl : imageUrl,
          sourceUrl,
          width: wMatch ? Number(wMatch[1]) : 0,
          height: hMatch ? Number(hMatch[1]) : 0,
        });
      }
      return items;
    } catch {
      return [];
    }
  };

  const resultPromise = bingQueue.then(task, task);
  bingQueue = resultPromise.catch(() => []);
  return resultPromise;
}

/**
 * Search real bottle & label photos via Bing Images Async (returns exact label/bottle photos
 * from CellarTracker, Vivino, SAQ, iDealwine, and French cavistes, plus hotlink-proof thumbnails).
 */
async function searchBingBottleImages(
  input: WinePhotoQueryInput
): Promise<WinePhotoCandidate[]> {
  const cleanedName = cleanPlocSearchTerm(input.nom);
  const cleanedProd = cleanPlocSearchTerm(input.producteur || '');
  const cleanedApp = cleanPlocSearchTerm(input.appellation || '');
  const year =
    input.millesime && input.millesime >= 1950 && input.millesime <= 2035 ? String(input.millesime) : '';

  const caviste = buildCavisteQuery(input);
  if (!caviste) return [];

  const queries: string[] = [];
  const pushQuery = (q: string) => {
    const trimmed = q.replace(/\s+/g, ' ').trim();
    if (trimmed.length >= 4 && !queries.includes(trimmed)) {
      queries.push(trimmed);
    }
  };

  pushQuery([caviste, year, 'vin'].filter(Boolean).join(' '));
  if (year) {
    pushQuery([caviste, 'vin bouteille'].filter(Boolean).join(' '));
  }
  // Independent estate / parent-owner fallback (e.g. "Château Mazerat Saint-Émilion" without "Angélus")
  const nameApp = [
    cleanedName,
    cleanedApp && !stripAccentsLower(cleanedName).includes(stripAccentsLower(cleanedApp)) ? cleanedApp : '',
  ]
    .filter(Boolean)
    .join(' ')
    .trim();
  if (nameApp && nameApp.toLowerCase() !== caviste.toLowerCase()) {
    pushQuery(`${nameApp} vin`);
  }
  if (cleanedProd && cleanedProd.toLowerCase() !== cleanedName.toLowerCase() && cleanedApp) {
    pushQuery(`${cleanedProd} ${cleanedApp} vin`);
  }

  // Concise core-token query (strips "Domaine", "Château", "Cuvée", "1er cru" noise — e.g. "lapalus syrah", "gilles terres blanches")
  const coreProdToks = tokenizeForMatch(cleanedProd);
  const coreNomToks = tokenizeForMatch(cleanedName).filter(
    (t) => t !== 'cuvee' && !coreProdToks.includes(t)
  );
  if (coreProdToks.length > 0 && coreNomToks.length > 0) {
    pushQuery([...coreProdToks, ...coreNomToks].slice(0, 5).join(' '));
    // Also try singularized producer surname when it ends in "s" (e.g. "Gilles" -> "Gille")
    const lastP = coreProdToks[coreProdToks.length - 1];
    if (lastP.length >= 6 && lastP.endsWith('s')) {
      const singularProd = [...coreProdToks.slice(0, -1), lastP.slice(0, -1)];
      pushQuery([...singularProd, ...coreNomToks].slice(0, 5).join(' '));
    }
  }

  const out: WinePhotoCandidate[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < queries.length; i++) {
    const q = queries[i];
    const rawItems = await fetchBingImagesAsync(q);
    for (const item of rawItems) {
      const dom = extractDomain(item.sourceUrl) || extractDomain(item.imageUrl);
      const imgDom = extractDomain(item.imageUrl);
      if (BING_SKIP_PAGE_DOMAINS.some((skip) => dom.includes(skip) || imgDom.includes(skip))) {
        continue;
      }
      if (dom.includes('lefigaro.fr') && !dom.includes('avis-vin.lefigaro.fr')) {
        continue;
      }
      const key = item.imageUrl.split('?')[0];
      if (!key || seen.has(key)) continue;

      const score = scorePhotoCandidate(
        {
          title: item.title,
          imageUrl: item.imageUrl,
          sourceUrl: item.sourceUrl,
          width: item.width,
          height: item.height,
        },
        input
      );
      if (score < 45) continue;
      seen.add(key);

      out.push({
        title: item.title || input.nom,
        sourceUrl: item.sourceUrl,
        imageUrl: item.imageUrl,
        thumbnailUrl: item.thumbnailUrl,
        width: item.width,
        height: item.height,
        domain: dom || imgDom,
        score,
      });
    }

    const strongCount = out.filter((c) => c.score >= 95).length;
    if (i === 0 && strongCount >= 3) break;
    if (i >= 1 && out.filter((c) => c.score >= 70).length >= 3) break;
  }

  out.sort((a, b) => b.score - a.score);
  return out;
}

/**
 * Search real bottle & label photos across Millésima, Caves Carrière, Comptoir des Millésimes,
 * Château.net, Vin Malin, French Shopify cavistes, DuckDuckGo web search, and official domaine sites.
 */
export async function searchRealBottlePhotos(
  input: WinePhotoQueryInput,
  limit = 8
): Promise<WinePhotoCandidate[]> {
  const cavisteQuery = buildCavisteQuery(input);
  if (!cavisteQuery) return [];

  const cleanedName = cleanPlocSearchTerm(input.nom);
  const cleanedProd = cleanPlocSearchTerm(input.producteur || '');
  const cleanedApp = cleanPlocSearchTerm(input.appellation || '');
  const namePlusApp = [cleanedName, cleanedApp && !stripAccentsLower(cleanedName).includes(stripAccentsLower(cleanedApp)) ? cleanedApp : '']
    .filter(Boolean)
    .join(' ')
    .trim();

  // Primary resilient French wine sources (non-Shopify, wide everyday + fine wine coverage)
  const primaryTasks: Array<Promise<WinePhotoCandidate[]>> = [
    searchMillesimaDirect({
      ...input,
      nom: cleanedName || input.nom,
      producteur: cleanedProd || input.producteur,
    }),
    searchCavesCarriere(cavisteQuery, input),
    searchComptoirDesMillesimes(cavisteQuery, input),
    searchChateaunet(cavisteQuery, input),
    searchVinMalin(cavisteQuery, input),
  ];

  // Producer-only secondary query on the largest archives boosts recall when PLOC cuvée wording differs
  const prodTokens = tokenizeForMatch(cleanedProd);
  if (cleanedProd && prodTokens.length > 0 && cleanedProd.toLowerCase() !== cavisteQuery.toLowerCase()) {
    primaryTasks.push(searchCavesCarriere(cleanedProd, input));
    primaryTasks.push(searchComptoirDesMillesimes(cleanedProd, input));
    primaryTasks.push(searchChateaunet(cleanedProd, input));
  }

  const primarySettled = await Promise.allSettled(primaryTasks);
  const all: WinePhotoCandidate[] = [];
  for (const res of primarySettled) {
    if (res.status === 'fulfilled') all.push(...res.value);
  }

  const seen = new Set<string>();
  const deduped: WinePhotoCandidate[] = [];
  const pushUnique = (items: WinePhotoCandidate[]) => {
    for (const item of items) {
      const key = (item.imageUrl || item.thumbnailUrl).split('?')[0];
      if (!key || seen.has(key)) continue;
      seen.add(key);
      deduped.push(item);
    }
  };
  pushUnique(all);

  // If combined query returned very few matches, retry with cleaned wine name + appellation
  if (
    deduped.filter((c) => c.score >= 70).length < 2 &&
    namePlusApp &&
    namePlusApp.toLowerCase() !== cavisteQuery.toLowerCase() &&
    namePlusApp.toLowerCase() !== cleanedProd.toLowerCase()
  ) {
    const retrySettled = await Promise.allSettled([
      searchCavesCarriere(namePlusApp, input),
      searchComptoirDesMillesimes(namePlusApp, input),
      searchChateaunet(namePlusApp, input),
      searchVinMalin(namePlusApp, input),
    ]);
    for (const res of retrySettled) {
      if (res.status === 'fulfilled') pushUnique(res.value);
    }
  }

  // Bing Images Async: broadest real-world coverage (CellarTracker, Vivino, SAQ, iDealwine, French cavistes)
  if (deduped.filter((c) => c.score >= 105).length < 3) {
    pushUnique(await searchBingBottleImages(input));
  }

  // Secondary bonus Shopify cavistes if we still don't have >= 3 strong hits
  if (deduped.filter((c) => c.score >= 85).length < 3) {
    const shopifySettled = await Promise.allSettled(
      FRENCH_SHOPIFY_CAVISTES.map((store) => searchShopifyCaviste(store, cavisteQuery, input))
    );
    for (const res of shopifySettled) {
      if (res.status === 'fulfilled') pushUnique(res.value);
    }
  }

  // DuckDuckGo web search whenever we still have fewer than 3 high-confidence hits
  if (deduped.filter((c) => c.score >= 85).length < 3) {
    pushUnique(await searchDuckDuckGoFallback(input));
  }

  // Official château/domaine website discovery fallback when merchants & image search return sparse results
  if (deduped.filter((c) => c.score >= 85).length < 2) {
    pushUnique(await searchOfficialDomaineWebsite(input));
  }

  deduped.sort((a, b) => b.score - a.score);
  return deduped.slice(0, Math.max(1, Math.min(limit, 12)));
}

/**
 * Search and download the single best verified real bottle/label photo for a wine.
 * Requires a minimum relevance score so unrelated bottles are never silently attached.
 */
export async function autoFetchBestRealBottlePhoto(input: WinePhotoQueryInput): Promise<{
  dataUrl: string;
  sourceDomain: string;
  sourceTitle: string;
  sourceUrl: string;
} | null> {
  const candidates = await searchRealBottlePhotos(input, 8);
  const qualified = candidates.filter((c) => c.score >= 62);
  if (qualified.length === 0) return null;

  for (const cand of qualified.slice(0, 5)) {
    if (cand.imageUrl) {
      try {
        const downloaded = await downloadSafeImageAsDataUrl(cand.imageUrl);
        return {
          dataUrl: downloaded.dataUrl,
          sourceDomain: cand.domain || downloaded.domain,
          sourceTitle: cand.title,
          sourceUrl: cand.sourceUrl,
        };
      } catch {
        // try thumbnail fallback below
      }
    }

    if (cand.thumbnailUrl && cand.thumbnailUrl !== cand.imageUrl) {
      try {
        const downloaded = await downloadSafeImageAsDataUrl(cand.thumbnailUrl);
        return {
          dataUrl: downloaded.dataUrl,
          sourceDomain: cand.domain || downloaded.domain,
          sourceTitle: cand.title,
          sourceUrl: cand.sourceUrl,
        };
      } catch {
        // try next candidate
      }
    }
  }

  return null;
}
