import {
  cleanPlocSearchTerm,
  decodeHtmlEntities,
  extractDomain,
  slugifyWineName,
  stripAccentsLower,
  tokenizeForMatch,
  validateSafeExternalUrl,
} from './winePhotoFinder.ts';

const SEARCH_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const MAX_HTML_BYTES = 2_800_000; // iDealwine Next.js pages embed ~2MB JSON state
const FETCH_TIMEOUT_MS = 7000;
const MIN_PRICE_EUR = 3;
const MAX_PRICE_EUR = 15000;

const FRENCH_SHOPIFY_CAVISTES = [
  'https://www.millesimes.com',
  'https://lacrypteduvin.fr',
  'https://www.petitescaves.com',
  'https://www.champmarket.com',
  'https://www.mareehaute.vin',
  'https://www.lepetitballon.com',
  'https://www.lesgrappes.com',
  'https://www.cavissima.com',
  'https://www.chaisdoeuvre.fr',
  'https://www.wine-in-black.fr',
];

const SHOPIFY_MULTIPACK_HEAVY_DOMAINS = new Set(['millesimes.com', 'cavissima.com']);

// Hosts that consistently serve Cloudflare 403 or non-EUR/unusable HTML to automated direct fetches
// (Note: iDealwine is queried via its public /fr/acheter-du-vin/domaine-* pages, which return HTTP 200 JSON state.)
const SKIP_FETCH_DOMAINS = new Set([
  'idealwine.com',
  'wine-searcher.com',
  'vivino.com',
  'cellartracker.com',
  'amazon.fr',
  'amazon.com',
  'ebay.fr',
  'ebay.com',
  'cdiscount.com',
  'leboncoin.fr',
  'pinterest.com',
  'pinterest.fr',
  'instagram.com',
  'facebook.com',
  'youtube.com',
  'wikipedia.org',
  'hachette-vins.com',
  'larvf.com',
  'avis-vin.lefigaro.fr',
  'gaultmillau.com',
  'bettanedesseauve.fr',
  'parker.com',
  'robertparker.com',
  'jancisrobinson.com',
  'guide-hachette',
  'lavinia.fr',
  'cashvin.com',
  'decantalo.com',
  'trouver-un-vin.com',
]);

const PREFERRED_MERCHANT_DOMAINS = [
  'idealwine.com',
  'millesima.fr',
  'millesima.com',
  'comptoirdesmillesimes.com',
  'vinatis.com',
  'chateaunet.com',
  'lesgrappes.com',
  'cavissima.com',
  'chaisdoeuvre.fr',
  'wine-in-black.fr',
  'lavinia.fr',
  'lavinia.com',
  'caves-carriere.fr',
  'chateauinternet.com',
  'vins-et-millesimes.com',
  'millesimes.com',
  'vin-malin.fr',
  'cashvin.com',
  'twil.fr',
  'nicolas.com',
  'lacrypteduvin.fr',
  'petitescaves.com',
  'champmarket.com',
  'mareehaute.vin',
  'lepetitballon.com',
  'biovino.fr',
  'avintures.fr',
  'prestige-cellar.com',
  'cotedorfinewines.com',
  'moncopaincaviste.com',
  'wineandco.com',
  'enviedechamp.com',
  'plus-de-bulles.com',
  'viniphile.fr',
  'vinsdumonde.com',
  'viniou.fr',
  'grands-vins-prives.com',
  'vin-et-champagne.com',
  'sodesvins.com',
  'bordeaux-tradition.com',
  'jean-merlaut.com',
  'chateaux-et-domaines.fr',
  'lespassionnesduvin.com',
  'cave-spirituelle.com',
  'mes-vins-en-ligne.com',
  '1855.com',
  'vinotheque-bordeaux.com',
  'comptoir-des-vins.com',
  'cavedusommelier.com',
  'vin-bio-nature.fr',
  'comptoirdesvignes.fr',
  'auchan.fr',
  'carrefour.fr',
  'leclercdrive.fr',
];

let ddgQueue: Promise<unknown> = Promise.resolve();
let ddgLastRequestAt = 0;
let ddgCooldownUntil = 0;
const DDG_MIN_INTERVAL_MS = 1000;
const shopifyCooldownUntil = new Map<string, number>();

export interface WinePriceQueryInput {
  idVin: string;
  nom: string;
  producteur?: string;
  millesime?: number | null;
  couleur?: string;
  appellation?: string;
  region?: string;
  formatBouteille?: string;
}

export interface WinePriceOffer {
  domain: string;
  title: string;
  url: string;
  priceEur: number;
  vintage?: number | null;
}

export interface WinePriceEstimateResult {
  idVin: string;
  priceEur: number;
  lowEur: number;
  highEur: number;
  offerCount: number;
  sourceLabel: string;
  sourceUrl: string;
  offers: WinePriceOffer[];
  checkedAt: string;
  matchKind?: 'exact' | 'closest_vintage';
  matchedVintage?: number | null;
}

export type BottleFormatBucket = 'half' | 'standard' | 'magnum' | 'jeroboam';

interface PartitionedOffers {
  exact: WinePriceOffer[];
  closest: WinePriceOffer[];
}

export function detectFormatBucket(raw?: string): BottleFormatBucket {
  const s = stripAccentsLower(raw ?? '');
  if (!s) return 'standard';
  if (/37[.,]5|375\s*ml|\bdemi\b/.test(s)) return 'half';
  if (/jeroboam|double\s*magnum|300\s*cl|\b3\s*l\b|\b3000\s*ml\b/.test(s)) return 'jeroboam';
  if (/magnum|150\s*cl|1[.,]5\s*l|1500\s*ml/.test(s)) return 'magnum';
  return 'standard';
}

export function mapIdealwineBottleSize(rawSize?: string): BottleFormatBucket | 'other' {
  const s = String(rawSize ?? '').toUpperCase().trim();
  if (s === 'BOUTEILLE' || s === 'BOTTLE') return 'standard';
  if (s === 'MAGNUM') return 'magnum';
  if (s === 'DEMI' || s === 'DEMI_BOUTEILLE' || s === 'HALF' || s === 'FILLETTE' || s === 'CLAVELIN') {
    return 'half';
  }
  if (s === 'DOUBLE_MAGNUM' || s === 'JEROBOAM') return 'jeroboam';
  return 'other';
}

export function isMultipackOrCaseText(raw: string): boolean {
  const s = stripAccentsLower(raw);
  return (
    /\b(caisse|coffret|lot|pack|carton|box|assortiment)\s*(?:bois\s*)?(?:d['’]origine\s*)?(?:de\s*)?(?:2|3|4|5|6|12|18|24)\b/.test(s) ||
    /\bcaisse\s+(?:de\s*)?(?:bois|origine|panachee|d['’]origine)\b/.test(s) ||
    /\b(?:2|3|4|6|12)\s*[x×]\s*(?:75|37[.,]5|150|750|375|1500)\b/.test(s) ||
    /\b(?:2|3|4|5|6|12|18|24)\s*(?:bouteilles|bt|flacons|cols)\b/.test(s) ||
    /\bpar\s*(?:2|3|6|12)\b/.test(s) ||
    /\b(?:cb|cbo|oc|owc|cc)\s*[-]?\s*(?:2|3|6|12)\b/.test(s) ||
    /\b(?:lot|caisse)[-_](?:de[-_])?(?:2|3|6|12)\b/.test(s)
  );
}

/**
 * Checks whether a URL path or query encodes an explicit bottle format incompatible with `targetFormat`.
 * Carefully avoids matching vintage years (1950–2035) or long numeric product IDs (e.g. 1112146).
 */
export function hasIncompatibleFormatInUrl(targetFormat: BottleFormatBucket, rawUrl: string): boolean {
  let pathPart = rawUrl.toLowerCase();
  try {
    const parsed = new URL(rawUrl);
    pathPart = `${parsed.pathname}${parsed.search}`.toLowerCase();
  } catch {
    // keep rawUrl lowercased
  }

  if (
    /(?:^|[-/_])(?:caisse-de-\d+|caisse-\d+|caisse-bois|lot-de-\d+|cb6|cb12|cbo6|cbo12|owc6|owc12|oc6|oc12|coffret-de-\d+|pack-de-\d+)(?:$|[-/_.?#])/.test(
      pathPart
    )
  ) {
    return true;
  }

  const urlHasHalf =
    /(?:^|[-/_])(?:demi-bouteille|37-?5\s*cl|375\s*ml|0?37(?:cl)?)(?:$|[-/_.?#])/.test(pathPart) &&
    !/(?:19|20)\d{2}-0?37\d/.test(pathPart);
  const urlHasMagnum =
    /(?:^|[-/_])(?:magnum|150(?:cl)?|1500ml|1-5l)(?:$|[-/_.?#])/.test(pathPart) &&
    !/double[-_]magnum/.test(pathPart);
  const urlHasJeroboam =
    /(?:^|[-/_])(?:jeroboam|double[-_]magnum|300(?:cl)?|3000ml|3l)(?:$|[-/_.?#])/.test(pathPart);
  const urlHasOversized =
    /(?:^|[-/_])(?:rehoboam|methuselah|mathusalem|salmanazar|balthazar|nabuchodonosor|imperiale?|450(?:cl)?|500(?:cl)?|600(?:cl)?|900(?:cl)?|1200(?:cl)?|1500(?:cl)?)(?:$|[-/_.?#])/.test(
      pathPart
    );
  const urlHasStandardCode = /(?:^|[-/_])(?:075|75cl|750ml)(?:$|[-/_.?#])/.test(pathPart);

  if (targetFormat === 'standard') {
    return urlHasHalf || urlHasMagnum || urlHasJeroboam || urlHasOversized;
  }
  if (targetFormat === 'magnum') {
    return urlHasHalf || urlHasJeroboam || urlHasOversized || urlHasStandardCode;
  }
  if (targetFormat === 'jeroboam') {
    return urlHasHalf || urlHasMagnum || urlHasOversized || urlHasStandardCode;
  }
  if (targetFormat === 'half') {
    return urlHasMagnum || urlHasJeroboam || urlHasOversized || urlHasStandardCode;
  }
  return false;
}

export function hasCompatibleFormat(targetFormat: BottleFormatBucket, text: string): boolean {
  const s = stripAccentsLower(text);
  const mentionsDoubleMagnum = /double[- ]?magnum/.test(s);
  const mentionsOversized =
    /imperiale?|mathusalem|methuselah|salmanazar|balthazar|nabuchodonosor|rehoboam|450\s*cl|500\s*cl|600\s*cl|900\s*cl|1200\s*cl|1500\s*cl/.test(
      s
    );
  const mentionsMagnum =
    !mentionsDoubleMagnum && /\bmagnum\b|150\s*cl|1[.,]5\s*l|1500\s*ml/.test(s);
  const mentionsJeroboam =
    mentionsDoubleMagnum || /jeroboam|300\s*cl|\b3\s*l\b|3000\s*ml/.test(s);
  const mentionsHalf = /demi[- ]bouteille|37[.,]5\s*cl|375\s*ml|\bhalf\b/.test(s);
  const mentionsStandard = /75\s*cl|750\s*ml|0[.,]75\s*l/.test(s);

  if (targetFormat === 'standard') {
    return !mentionsMagnum && !mentionsJeroboam && !mentionsHalf && !mentionsOversized;
  }
  if (targetFormat === 'magnum') {
    return (
      mentionsMagnum &&
      !mentionsJeroboam &&
      !mentionsHalf &&
      !mentionsOversized &&
      !mentionsStandard
    );
  }
  if (targetFormat === 'jeroboam') {
    return mentionsJeroboam && !mentionsHalf && !mentionsStandard;
  }
  if (targetFormat === 'half') {
    return (
      mentionsHalf &&
      !mentionsMagnum &&
      !mentionsJeroboam &&
      !mentionsOversized &&
      !mentionsStandard
    );
  }
  return true;
}

export function parseNumericEuroPrice(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= MIN_PRICE_EUR && raw <= MAX_PRICE_EUR
      ? Math.round(raw * 100) / 100
      : null;
  }
  if (typeof raw !== 'string') return null;
  if (/\b(USD|GBP|CHF|CAD|JPY)\b|\$|£/.test(raw)) return null;

  const cleaned = raw
    .replace(/\u00a0|\u202f/g, ' ')
    .replace(/EUR|€/gi, '')
    .replace(/[^\d.,\s]/g, '')
    .trim();
  if (!cleaned) return null;

  let normalized = cleaned.replace(/\s+/g, '');
  const hasComma = normalized.includes(',');
  const hasDot = normalized.includes('.');
  if (hasComma && hasDot) {
    if (normalized.lastIndexOf(',') > normalized.lastIndexOf('.')) {
      normalized = normalized.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = normalized.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = normalized.split(',');
    if (parts.length === 2 && parts[1].length <= 2) {
      normalized = `${parts[0]}.${parts[1]}`;
    } else {
      normalized = normalized.replace(/,/g, '');
    }
  }

  const num = Number.parseFloat(normalized);
  if (!Number.isFinite(num) || num < MIN_PRICE_EUR || num > MAX_PRICE_EUR) {
    return null;
  }
  return Math.round(num * 100) / 100;
}

function extractVintageYear(text: string): number | null {
  const m = text.match(/\b(19[5-9]\d|20[0-3]\d)\b/);
  if (!m) return null;
  const y = Number.parseInt(m[1], 10);
  return Number.isFinite(y) && y >= 1950 && y <= 2035 ? y : null;
}

function isPreferredMerchant(domain: string): boolean {
  const d = domain.toLowerCase();
  return PREFERRED_MERCHANT_DOMAINS.some((p) => d === p || d.endsWith(`.${p}`));
}

function isSkippedDomain(domain: string): boolean {
  const d = domain.toLowerCase();
  for (const s of SKIP_FETCH_DOMAINS) {
    if (d === s || d.endsWith(`.${s}`) || d.includes(s)) return true;
  }
  return false;
}

function normalizeColorTerm(
  color?: string
): 'rouge' | 'blanc' | 'rose' | 'effervescent' | 'liquoreux' | '' {
  const c = stripAccentsLower(color ?? '');
  if (c.includes('rouge')) return 'rouge';
  if (c.includes('blanc')) return 'blanc';
  if (c.includes('rose')) return 'rose';
  if (
    c.includes('effervescent') ||
    c.includes('champagne') ||
    c.includes('cremant') ||
    c.includes('petillant')
  ) {
    return 'effervescent';
  }
  if (c.includes('liquoreux') || c.includes('moelleux') || c.includes('sauternes')) {
    return 'liquoreux';
  }
  return '';
}

function mapIdealwineColor(
  raw?: string
): 'rouge' | 'blanc' | 'rose' | 'effervescent' | 'liquoreux' | 'demi_sec' | '' {
  const c = String(raw ?? '').toUpperCase();
  if (c.includes('SPARKLING')) return 'effervescent';
  if (c.includes('DEMI_DRY') || c.includes('OFF_DRY')) return 'demi_sec';
  if (c.includes('LIQUOROUS') || c.includes('SWEET')) return 'liquoreux';
  if (c.includes('ROSE')) return 'rose';
  if (c.includes('WHITE')) return 'blanc';
  if (c.includes('RED')) return 'rouge';
  return '';
}

export function buildPriceSearchQuery(input: WinePriceQueryInput): string {
  const cleanName = cleanPlocSearchTerm(input.nom);
  const cleanProd = cleanPlocSearchTerm(input.producteur ?? '');
  const parts: string[] = [];

  if (cleanName) {
    parts.push(cleanName);
  }
  if (cleanProd) {
    const nameTokens = new Set(tokenizeForMatch(cleanName));
    const prodTokens = tokenizeForMatch(cleanProd);
    const prodAddsInfo = prodTokens.some((t) => t.length >= 4 && !nameTokens.has(t));
    if (prodAddsInfo && cleanName.length < 40) {
      parts.unshift(cleanProd);
    }
  }
  if (input.millesime && input.millesime >= 1950 && input.millesime <= 2035) {
    parts.push(String(input.millesime));
  }
  const color = normalizeColorTerm(input.couleur);
  if (color === 'rouge' || color === 'blanc' || color === 'rose') {
    const lowerName = stripAccentsLower(parts.join(' '));
    if (!lowerName.includes(color)) {
      parts.push(color === 'rose' ? 'rosé' : color);
    }
  }
  const fmt = detectFormatBucket(input.formatBouteille);
  if (fmt === 'magnum') parts.push('magnum');
  else if (fmt === 'half') parts.push('demi 37,5cl');
  else if (fmt === 'jeroboam') parts.push('jeroboam');

  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Strips verbose appellation/region tokens from long CSV wine names so merchant
 * search engines (PrestaShop/Magento/Shopify) return relevant product cards.
 */
export function extractCompactWineQuery(input: WinePriceQueryInput): string {
  let q = cleanPlocSearchTerm(input.nom);
  const appellation = cleanPlocSearchTerm(input.appellation ?? '');
  if (appellation && appellation.length >= 4) {
    const appNorm = stripAccentsLower(appellation).replace(/[-–—]/g, ' ').replace(/\s+/g, ' ').trim();
    const qNorm = stripAccentsLower(q).replace(/[-–—]/g, ' ').replace(/\s+/g, ' ');
    const idx = qNorm.indexOf(appNorm);
    if (idx !== -1 && q.length - appellation.length >= 5) {
      q = (q.slice(0, idx) + ' ' + q.slice(idx + appNorm.length)).replace(/\s+/g, ' ').trim();
    }
  }
  q = q
    .replace(/\b(premier|1er|grand)\s+cru\s*(?:class[ée])?\b/gi, ' ')
    .replace(
      /\b(c[ôo]tes[\s-]+du[\s-]+rh[ôo]ne|c[ôo]tes[\s-]+du[\s-]+roussillon(?:\s+villages)?|val[\s-]+de[\s-]+loire|vin[\s-]+de[\s-]+france|alsace\s+grand\s+cru|montlouis[\s-]+sur[\s-]+loire|nuits[\s-]+saint[\s-]+georges|ch[âa]teauneuf[\s-]+du[\s-]+pape|savenni[èe]res|bourgueil|faug[èe]res|patrimonio|anjou|vouvray|arbois|chablis)\b/gi,
      ' '
    )
    .replace(/\bby\s+[a-z0-9à-ÿ\s&'-]+$/gi, ' ')
    .replace(/\b(ch[aâ]teau|domaine\s+de\s+la|domaine\s+du|domaine\s+des|domaine)\b/gi, ' ')
    .replace(/\b(rouge|blanc|ros[ée])\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const prod = cleanPlocSearchTerm(input.producteur ?? '');
  if (prod) {
    const qLower = stripAccentsLower(q);
    const prodWords = tokenizeForMatch(prod).filter((w) => w.length >= 3);
    const alreadyHasProd = prodWords.length > 0 && prodWords.every((w) => qLower.includes(w));
    if (!alreadyHasProd && tokenizeForMatch(q).length <= 2) {
      q = `${prod} ${q}`.trim();
    }
  }
  return q || cleanPlocSearchTerm(input.nom);
}

/**
 * Generates clean candidate domain slugs for iDealwine's public
 * `/fr/acheter-du-vin/domaine-{slug}` listing pages.
 */
export function buildIdealwineDomainSlugs(input: WinePriceQueryInput): string[] {
  const slugs = new Set<string>();
  const addSlug = (raw: string) => {
    const s = slugifyWineName(cleanPlocSearchTerm(raw));
    if (!s || s.length < 4) return;
    slugs.add(s);
    const stripped = s
      .replace(/^domaine-de-la-/, '')
      .replace(/^domaine-du-/, '')
      .replace(/^domaine-des-/, '')
      .replace(/^domaine-d-/, '')
      .replace(/^domaine-de-/, '')
      .replace(/^domaine-/, '');
    if (stripped.length >= 4) slugs.add(stripped);
    const keepArticle = s.replace(/^domaine-de-/, '').replace(/^domaine-d-/, '');
    if (keepArticle.length >= 4 && keepArticle !== s) slugs.add(keepArticle);
    if (!s.startsWith('chateau-') && !s.startsWith('domaine-')) {
      slugs.add(`chateau-${s}`);
      slugs.add(`domaine-${s}`);
    }
    if (s.startsWith('clos-') && !s.startsWith('chateau-')) {
      slugs.add(`chateau-${s}`);
    }
  };

  if (input.producteur) {
    addSlug(input.producteur);
  }

  // Extract domain prefix from full CSV name (before appellation/cuvée keywords)
  const nom = cleanPlocSearchTerm(input.nom);
  const splitMatch = nom.match(
    /^(.+?)\s+(?:Nuits[\s-]Saint[\s-]Georges|Patrimonio|Montlouis[\s-]sur[\s-]Loire|Ch[âa]teauneuf[\s-]du[\s-]Pape|C[ôo]tes[\s-]du[\s-]Rh[ôo]ne|C[ôo]tes[\s-]du[\s-]Roussillon|Savenni[èe]res|Bourgueil|Faug[èe]res|Vouvray|Anjou|Val\s+de\s+Loire|Vin\s+de\s+France|Chablis|Arbois|Alsace|Corton|Hunter\s+Valley|Grand\s+Cru|Premier\s+Cru|1er\s+Cru|Clos\s+de\s+Mosny|Barth[ée]lemy)/i
  );
  if (splitMatch?.[1]) {
    addSlug(splitMatch[1]);
  }
  addSlug(nom);

  // Explicit handling for "Bénédicte & Stéphane Tissot" style names
  if (/&|\bet\b/i.test(nom)) {
    const afterAmp = nom.split(/&|\bet\b/i).slice(1).join(' ').trim();
    if (afterAmp) {
      const m = afterAmp.match(/^([A-Za-zÀ-ÿ'-]+\s+[A-Za-zÀ-ÿ'-]+)/);
      if (m?.[1]) addSlug(m[1]);
    }
  }

  return Array.from(slugs).slice(0, 6);
}

export function isCandidateMatchingWine(
  input: WinePriceQueryInput,
  candidateTitle: string,
  candidateUrl: string
): { matches: boolean; score: number } {
  const combinedRaw = `${candidateTitle} ${candidateUrl.replace(/[-_/]+/g, ' ')}`;
  if (isMultipackOrCaseText(candidateTitle)) {
    return { matches: false, score: -1 };
  }

  const fmt = detectFormatBucket(input.formatBouteille);
  if (!hasCompatibleFormat(fmt, candidateTitle)) {
    return { matches: false, score: -1 };
  }
  if (hasIncompatibleFormatInUrl(fmt, candidateUrl)) {
    return { matches: false, score: -1 };
  }

  const titleLower = stripAccentsLower(candidateTitle);
  const combinedLower = stripAccentsLower(combinedRaw);

  // Strict vintage check when input has a vintage
  if (input.millesime && input.millesime >= 1950 && input.millesime <= 2035) {
    const targetYear = String(input.millesime);
    const hasTargetYear =
      new RegExp(`\\b${targetYear}\\b`).test(combinedLower) || combinedLower.includes(targetYear);
    if (!hasTargetYear) return { matches: false, score: -1 };

    const titleYears = [...new Set(candidateTitle.match(/\b(19[5-9]\d|20[0-3]\d)\b/g) ?? [])];
    if (titleYears.length > 0 && !titleYears.includes(targetYear)) {
      return { matches: false, score: -1 };
    }
  }

  // Strict color guard (only when conflicting color is NOT part of the wine's own name)
  const targetColor = normalizeColorTerm(input.couleur);
  const targetNameLower = stripAccentsLower(
    `${input.nom} ${input.producteur ?? ''} ${input.appellation ?? ''}`
  );
  if (targetColor === 'rouge') {
    if (/\bblanc\b/.test(titleLower) && !/\bblanc\b/.test(targetNameLower)) {
      return { matches: false, score: -1 };
    }
    if (/\brose\b/.test(titleLower) && !/\brose\b/.test(targetNameLower)) {
      return { matches: false, score: -1 };
    }
  } else if (targetColor === 'blanc') {
    if (/\brouge\b/.test(titleLower) && !/\brouge\b/.test(targetNameLower)) {
      return { matches: false, score: -1 };
    }
    if (/\brose\b/.test(titleLower) && !/\brose\b/.test(targetNameLower)) {
      return { matches: false, score: -1 };
    }
  } else if (targetColor === 'rose') {
    if (/\brouge\b/.test(titleLower) && !/\brouge\b/.test(targetNameLower)) {
      return { matches: false, score: -1 };
    }
    if (/\bblanc\b/.test(titleLower) && !/\bblanc\b/.test(targetNameLower)) {
      return { matches: false, score: -1 };
    }
  }

  // Enforce Vouvray / Loire sugar level distinction (Sec vs Demi-Sec vs Moelleux)
  const targetHasDemiSec = /demi[- ]?sec/.test(targetNameLower);
  const targetHasMoelleux = /moelleux|liquoreux/.test(targetNameLower);
  const targetHasSec = /\bsec\b/.test(targetNameLower) && !targetHasDemiSec;
  if (targetHasDemiSec && !/demi[- ]?sec/.test(titleLower)) {
    return { matches: false, score: -1 };
  }
  if (targetHasMoelleux && !/moelleux|liquoreux/.test(titleLower)) {
    return { matches: false, score: -1 };
  }
  if (targetHasSec && (/demi[- ]?sec/.test(titleLower) || /moelleux|liquoreux/.test(titleLower))) {
    return { matches: false, score: -1 };
  }

  const genericTokens = new Set([
    'chateau', 'domaine', 'clos', 'cuvee', 'grand', 'cru', 'premier',
    '1er', 'vin', 'france', 'bordeaux', 'bourgogne', 'rhone', 'loire', 'alsace',
    'champagne', 'languedoc', 'roussillon', 'rouge', 'blanc', 'rose', 'sec',
    'demi', 'moelleux', 'liquoreux', 'effervescent', 'bouteille', 'magnum',
    'cotes', 'cote', 'val', 'vals', 'sainte', 'saint', 'vieilles', 'vignes',
    'maison', 'famille', 'les', 'des', 'aux', 'sur', 'sous', 'pour', 'par',
  ]);

  const rawNameTokens = tokenizeForMatch(cleanPlocSearchTerm(input.nom));
  const rawProdTokens = tokenizeForMatch(cleanPlocSearchTerm(input.producteur ?? ''));
  const rawAppTokens = tokenizeForMatch(cleanPlocSearchTerm(input.appellation ?? ''));
  const prodSet = new Set(rawProdTokens.filter((t) => t.length >= 3 && !genericTokens.has(t)));
  const appSet = new Set(rawAppTokens.filter((t) => t.length >= 3 && !genericTokens.has(t)));

  const distinctTarget = [...new Set([...rawNameTokens, ...rawProdTokens])].filter(
    (t) => t.length >= 3 && !genericTokens.has(t)
  );
  const coreNameTokens = [...new Set(rawNameTokens)].filter(
    (t) => t.length >= 3 && !genericTokens.has(t)
  );
  const mustTokens = coreNameTokens.length > 0 ? coreNameTokens : distinctTarget;

  if (mustTokens.length === 0) {
    return { matches: false, score: -1 };
  }

  let matchedCore = 0;
  for (const t of mustTokens) {
    if (combinedLower.includes(t)) matchedCore++;
  }
  const coreRatio = matchedCore / mustTokens.length;

  if (mustTokens.length === 1 && matchedCore < 1) return { matches: false, score: -1 };
  if (mustTokens.length >= 2 && coreRatio < 0.72) return { matches: false, score: -1 };

  // Enforce defining cuvée/parcel tokens separately from producer & appellation tokens so
  // e.g. "Clos de Mosny" never matches "Clos Michet" and "Faugères Jadis" never matches "Valinière".
  const cuveeTokens = coreNameTokens.filter((t) => !prodSet.has(t) && !appSet.has(t));
  if (cuveeTokens.length > 0) {
    let matchedCuvee = 0;
    for (const ct of cuveeTokens) {
      if (combinedLower.includes(ct)) matchedCuvee++;
    }
    const cuveeRatio = matchedCuvee / cuveeTokens.length;
    if (cuveeTokens.length <= 2 && matchedCuvee < cuveeTokens.length) {
      return { matches: false, score: -1 };
    }
    if (cuveeTokens.length >= 3 && cuveeRatio < 0.75) {
      return { matches: false, score: -1 };
    }
  } else if (
    appSet.size > 0 &&
    mustTokens.every((t) => prodSet.has(t)) &&
    !/\b(chateau|clos)\b/i.test(stripAccentsLower(input.nom))
  ) {
    // When wine name is ONLY the producer name (e.g. "Marthe Henry"), enforce appellation match
    const matchedApp = [...appSet].some((at) => combinedLower.includes(at));
    if (!matchedApp) return { matches: false, score: -1 };
  }

  // Guard hyphenated multi-word wine/cuvée names (e.g. "Lacoste-Borie" vs "Château Grand-Puy-Lacoste ... Borie")
  const hyphenPairs = stripAccentsLower(cleanPlocSearchTerm(input.nom)).matchAll(
    /\b([a-z]{4,})-([a-z]{4,})\b/g
  );
  const titleWordsNorm = stripAccentsLower(candidateTitle).replace(/[^a-z0-9]+/g, ' ');
  for (const hp of hyphenPairs) {
    if (hp[1] === 'saint' || hp[1] === 'sainte' || hp[1] === 'grand' || hp[2] === 'loire' || hp[2] === 'rhone') {
      continue;
    }
    if (!titleWordsNorm.includes(`${hp[1]} ${hp[2]}`)) {
      return { matches: false, score: -1 };
    }
  }

  // Enforce numbered cuvées like "Vat 1" vs "Vat 47"
  const numberedCuvee = stripAccentsLower(input.nom).match(/\b(vat|lot|no|num|cuvee)\s*([0-9]{1,3})\b/);
  if (numberedCuvee) {
    const numRe = new RegExp(`\\b${numberedCuvee[1]}\\s*${numberedCuvee[2]}\\b`);
    if (!numRe.test(titleLower)) return { matches: false, score: -1 };
  }

  // Preserve short dotted/uppercase cuvée codes like "D.D.", "DD", "VV" so we never match a totally different cuvée
  // from the same producer (e.g. Tissot Arbois D.D. 28€ vs Tissot La Tour de Curon 135€).
  const shortCuveeCodes = new Set<string>();
  const dottedMatches = input.nom.matchAll(
    /(?:^|[\s(['"-])((?:[A-Za-z]\.){2,}[A-Za-z]?)(?=$|[\s)\],'"-])/g
  );
  for (const dm of dottedMatches) {
    const compact = dm[1].replace(/\./g, '').toLowerCase();
    if (compact.length >= 2 && compact.length <= 4) shortCuveeCodes.add(compact);
  }
  const upperCodes = input.nom.match(/\b[A-Z]{2,3}\b/g) ?? [];
  const ignoredUpper = new Set([
    'AOC', 'AOP', 'IGP', 'VDF', 'VIN', 'CRU', 'SEC', 'BRU', 'DEM', 'BIO', 'NV',
    'DE', 'DU', 'LA', 'LE', 'ET', 'EN',
  ]);
  for (const uc of upperCodes) {
    if (!ignoredUpper.has(uc)) shortCuveeCodes.add(uc.toLowerCase());
  }
  if (shortCuveeCodes.size > 0) {
    const candCompactWords = new Set(
      stripAccentsLower(candidateTitle)
        .replace(/([a-z])\.([a-z])/g, '$1$2')
        .replace(/([a-z])\.([a-z])/g, '$1$2')
        .replace(/[^a-z0-9]+/g, ' ')
        .split(/\s+/)
        .filter(Boolean)
    );
    for (const code of shortCuveeCodes) {
      if (!candCompactWords.has(code)) return { matches: false, score: -1 };
    }
  }

  // When the wine name alone is very generic (e.g. "Cuvée Syrah"), also require producer token match if known
  const distinctProdOnly = [...new Set(rawProdTokens)].filter(
    (t) => t.length >= 4 && !genericTokens.has(t) && !coreNameTokens.includes(t)
  );
  if (coreNameTokens.length <= 1 && distinctProdOnly.length > 0) {
    const prodMatched = distinctProdOnly.some((t) => combinedLower.includes(t));
    if (!prodMatched) return { matches: false, score: -1 };
  }

  // Avoid matching secondary or special/luxury cuvées if not in target name
  const secondaryMarkers = [
    'heritage',
    'second vin',
    '2nd vin',
    'reserve de',
    'petit ',
    'mademoiselle',
    'demoiselle',
    'l esprit de',
    'lesprit de',
    'pavillon de',
    'chapelle de',
    'croix de',
    'echo de',
    'le plus de',
    'le plus',
    'alter ego',
    'carruades',
    'les fiefs',
    'dame de',
    'dames de',
    'les pagodes',
    'pagodes de',
    'le petit ',
    'fleur de ',
    'hommage',
    'petite siberie',
    'tour de curon',
    'en barberon',
    'cuvee speciale',
    'reserve personnelle',
    'tete de cuvee',
    'les sorcieres',
    'sorciere',
  ];
  for (const marker of secondaryMarkers) {
    if (marker === 'le plus') {
      if (/\ble plus\b/.test(titleLower) && !/\ble plus\b/.test(targetNameLower)) {
        return { matches: false, score: -1 };
      }
      continue;
    }
    if (titleLower.includes(marker) && !targetNameLower.includes(marker.trim())) {
      return { matches: false, score: -1 };
    }
  }

  let score = coreRatio * 100;
  const domain = extractDomain(candidateUrl);
  if (isPreferredMerchant(domain)) score += 25;
  if (input.millesime && new RegExp(`\\b${input.millesime}\\b`).test(titleLower)) score += 20;
  if (fmt !== 'standard') score += 10;

  return { matches: true, score };
}

function isExplicitSingleBottleVariant(text: string, targetFormat: BottleFormatBucket): boolean {
  const s = stripAccentsLower(text);
  if (targetFormat === 'standard') {
    return /\b1\s*bouteille\b/.test(s) || /\b75\s*cl\b|\b750\s*ml\b/.test(s);
  }
  if (targetFormat === 'magnum') {
    return /\bmagnum\b|\b150\s*cl\b|\b1[.,]5\s*l\b/.test(s);
  }
  if (targetFormat === 'half') {
    return /\bdemi\b|37[.,]5\s*cl|375\s*ml/.test(s);
  }
  if (targetFormat === 'jeroboam') {
    return /jeroboam|double[- ]?magnum|300\s*cl/.test(s);
  }
  return false;
}

/**
 * Extracts structured EUR single-bottle offer price from merchant HTML
 * (JSON-LD Product/ProductGroup/Offer -> OpenGraph/meta -> Microdata).
 */
export function extractStructuredPriceFromHtml(
  html: string,
  targetFormat: BottleFormatBucket = 'standard',
  pageUrl = ''
): {
  priceEur: number;
  title: string;
} | null {
  if (pageUrl && hasIncompatibleFormatInUrl(targetFormat, pageUrl)) {
    return null;
  }

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const pageTitle = titleMatch
    ? decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, '')).trim()
    : '';
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const h1Title = h1Match
    ? decodeHtmlEntities(h1Match[1].replace(/<[^>]+>/g, ''))
        .replace(/\s+/g, ' ')
        .trim()
    : '';
  const ogTitleMatch =
    html.match(/property=["']og:title["'][^>]*content=["']([^"']+)["']/i) ??
    html.match(/content=["']([^"']+)["'][^>]*property=["']og:title["']/i);
  const ogTitle = ogTitleMatch ? decodeHtmlEntities(ogTitleMatch[1]).trim() : '';
  const ogDescMatch =
    html.match(/property=["']og:description["'][^>]*content=["']([^"']+)["']/i) ??
    html.match(/content=["']([^"']+)["'][^>]*property=["']og:description["']/i);
  const ogDesc = ogDescMatch ? decodeHtmlEntities(ogDescMatch[1]).trim() : '';

  const pageHeaderContext = `${h1Title} ${ogTitle} ${pageTitle}`;

  const ldMatches = html.matchAll(
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  );
  const ldCandidates: Array<{ priceEur: number; title: string; priority: number }> = [];

  const visitLd = (node: unknown, inheritedName = '', inheritedDesc = '') => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) visitLd(item, inheritedName, inheritedDesc);
      return;
    }
    const obj = node as Record<string, unknown>;
    const typeRaw = obj['@type'];
    const types = Array.isArray(typeRaw) ? typeRaw.map(String) : [String(typeRaw ?? '')];
    const name =
      typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : inheritedName;
    const desc =
      typeof obj.description === 'string' && obj.description.trim()
        ? obj.description.trim()
        : inheritedDesc;
    const sku = typeof obj.sku === 'string' ? obj.sku.trim() : '';
    const offerUrl = typeof obj.url === 'string' ? obj.url.trim() : '';

    if (obj['@graph']) {
      visitLd(obj['@graph'], name, desc);
    }

    const isOfferLike = types.some((t) => t === 'Offer' || t === 'AggregateOffer');
    if (isOfferLike) {
      const rawCurrency = obj.priceCurrency;
      const currency =
        rawCurrency === undefined || rawCurrency === null
          ? 'EUR'
          : String(rawCurrency).toUpperCase().trim();
      if (currency !== 'EUR' && currency !== '€' && currency !== '') return;

      const p = parseNumericEuroPrice(obj.price) ?? parseNumericEuroPrice(obj.lowPrice);
      if (p === null) return;

      if (isMultipackOrCaseText(`${name} ${sku}`)) return;
      if (!name && isMultipackOrCaseText(pageHeaderContext)) return;

      if (name && !hasCompatibleFormat(targetFormat, name)) return;
      if (offerUrl && hasIncompatibleFormatInUrl(targetFormat, offerUrl)) return;

      const hasFormatHintInName =
        /magnum|jeroboam|37[.,]5|375\s*ml|75\s*cl|750\s*ml|150\s*cl|300\s*cl|bouteille/i.test(
          name
        );
      if (!hasFormatHintInName && h1Title && !hasCompatibleFormat(targetFormat, h1Title)) return;

      if (/\/(?:cc|cb|cbo|oc|owc)\/(?:6|12|24)\b/i.test(sku)) return;
      if (
        desc &&
        isMultipackOrCaseText(desc.slice(0, 120)) &&
        !isExplicitSingleBottleVariant(name, targetFormat)
      ) {
        return;
      }

      let priority = 10;
      if (isExplicitSingleBottleVariant(`${name} ${sku}`, targetFormat)) priority += 30;
      if (/instock/i.test(String(obj.availability ?? ''))) priority += 5;

      if (
        ldCandidates.length === 0 &&
        !hasFormatHintInName &&
        isMultipackOrCaseText(`${h1Title} ${ogTitle}`)
      ) {
        return;
      }

      ldCandidates.push({ priceEur: p, title: name || h1Title || pageTitle, priority });
      return;
    }

    const isProductLike = types.some((t) => t === 'Product' || t === 'ProductGroup');
    if (isProductLike) {
      if (obj.hasVariant) visitLd(obj.hasVariant, name, desc);
      if (obj.offers) visitLd(obj.offers, name, desc);
    }
  };

  for (const m of ldMatches) {
    try {
      const parsed = JSON.parse(m[1].trim());
      visitLd(parsed);
    } catch {
      // Ignore malformed JSON-LD block
    }
  }

  if (ldCandidates.length > 0) {
    ldCandidates.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.priceEur - b.priceEur;
    });
    const best = ldCandidates[0];
    if (best.priority < 30 && isMultipackOrCaseText(`${best.title} ${h1Title} ${ogTitle}`)) {
      return null;
    }
    return { priceEur: best.priceEur, title: best.title };
  }

  if (isMultipackOrCaseText(`${h1Title} ${ogTitle} ${ogDesc.slice(0, 120)}`)) return null;
  if (!hasCompatibleFormat(targetFormat, `${h1Title} ${ogTitle}`)) return null;

  const currencyMatch = html.match(
    /(?:product|og):price:currency["'][^>]*content=["']([^"']+)["']/i
  );
  const metaCurrency = currencyMatch ? currencyMatch[1].trim().toUpperCase() : 'EUR';
  if (metaCurrency === 'EUR' || metaCurrency === '€') {
    const metaPriceMatch =
      html.match(/(?:product|og):price:amount["'][^>]*content=["']([^"']+)["']/i) ??
      html.match(/content=["']([^"']+)["'][^>]*property=["'](?:product|og):price:amount["']/i);
    if (metaPriceMatch) {
      const p = parseNumericEuroPrice(metaPriceMatch[1]);
      if (p !== null) return { priceEur: p, title: h1Title || ogTitle || pageTitle };
    }
  }

  const microCurrencyMatch = html.match(
    /itemprop=["']priceCurrency["'][^>]*content=["']([^"']+)["']/i
  );
  const microCurrency = microCurrencyMatch ? microCurrencyMatch[1].trim().toUpperCase() : 'EUR';
  if (microCurrency === 'EUR' || microCurrency === '€') {
    const microPriceMatch = html.match(/itemprop=["']price["'][^>]*content=["']([^"']+)["']/i);
    if (microPriceMatch) {
      const p = parseNumericEuroPrice(microPriceMatch[1]);
      if (p !== null) return { priceEur: p, title: h1Title || ogTitle || pageTitle };
    }
  }

  return null;
}

export function computeRobustPriceSummary(offers: WinePriceOffer[]): {
  priceEur: number;
  lowEur: number;
  highEur: number;
  filtered: WinePriceOffer[];
} | null {
  if (offers.length === 0) return null;
  const sorted = [...offers].sort((a, b) => a.priceEur - b.priceEur);
  const medianOf = (arr: WinePriceOffer[]) => {
    const mid = Math.floor(arr.length / 2);
    return arr.length % 2 === 1
      ? arr[mid].priceEur
      : (arr[mid - 1].priceEur + arr[mid].priceEur) / 2;
  };

  let filtered = sorted;
  if (sorted.length >= 3) {
    const initialMed = medianOf(sorted);
    const trimmed = sorted.filter(
      (o) => o.priceEur >= initialMed * 0.45 && o.priceEur <= initialMed * 2.2
    );
    if (trimmed.length >= 2) filtered = trimmed;
  } else if (sorted.length === 2 && sorted[1].priceEur > sorted[0].priceEur * 2.5) {
    // When exactly 2 offers diverge wildly (e.g. single bottle 29€ vs mislabeled case/special cuvée 147€),
    // prefer the single-bottle lower offer instead of averaging them.
    filtered = [sorted[0]];
  }

  const rawMed = medianOf(filtered);
  const roundPrice = (v: number) => {
    if (v >= 50) return Math.round(v);
    if (v >= 20) return Math.round(v * 2) / 2;
    return Math.round(v * 10) / 10;
  };

  return {
    priceEur: roundPrice(rawMed),
    lowEur: roundPrice(filtered[0].priceEur),
    highEur: roundPrice(filtered[filtered.length - 1].priceEur),
    filtered,
  };
}

async function fetchSafeHtml(rawUrl: string): Promise<string | null> {
  try {
    const url = await validateSafeExternalUrl(rawUrl);
    const res = await fetch(url.toString(), {
      headers: {
        'User-Agent': SEARCH_UA,
        'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.6',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const ct = (res.headers.get('content-type') ?? '').toLowerCase();
    if (ct && !ct.includes('html') && !ct.includes('xml')) return null;

    const reader = res.body?.getReader();
    if (!reader) return await res.text();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (total < MAX_HTML_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
    reader.cancel().catch(() => {});
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(merged);
  } catch {
    return null;
  }
}

/**
 * Pure parser for iDealwine `__NEXT_DATA__` `prod_lots` hits on public
 * `/fr/acheter-du-vin/domaine-{slug}` pages.
 */
export function parseIdealwineNextDataOffers(
  html: string,
  input: WinePriceQueryInput,
  pageUrl: string
): PartitionedOffers {
  const exact: WinePriceOffer[] = [];
  const closest: WinePriceOffer[] = [];
  const targetFmt = detectFormatBucket(input.formatBouteille);
  const targetColor = normalizeColorTerm(input.couleur);
  const targetYear =
    input.millesime && input.millesime >= 1950 && input.millesime <= 2035 ? input.millesime : null;

  const nd = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!nd) return { exact, closest };

  let hits: Array<Record<string, unknown>> = [];
  try {
    const parsed = JSON.parse(nd[1]) as {
      props?: {
        pageProps?: {
          serverState?: {
            initialResults?: {
              prod_lots?: {
                results?: Array<{ hits?: Array<Record<string, unknown>> }>;
              };
            };
          };
        };
      };
    };
    hits = parsed?.props?.pageProps?.serverState?.initialResults?.prod_lots?.results?.[0]?.hits ?? [];
  } catch {
    return { exact, closest };
  }

  const inputNoYear: WinePriceQueryInput = { ...input, millesime: null };

  for (const hit of hits) {
    const hitSize = mapIdealwineBottleSize(String(hit.bottleSize ?? ''));
    if (hitSize !== targetFmt) continue;

    const unitObj = hit.unitPriceByCountry as { FR?: number } | undefined;
    const rawCents = typeof unitObj?.FR === 'number' ? unitObj.FR : null;
    if (rawCents === null || rawCents <= 0) continue;
    const priceEur = parseNumericEuroPrice(Math.round((rawCents / 100) * 100) / 100);
    if (priceEur === null) continue;

    const hitColor = mapIdealwineColor(String(hit.color ?? ''));
    if (targetColor === 'rouge' && hitColor && hitColor !== 'rouge') continue;
    if (
      targetColor === 'blanc' &&
      hitColor &&
      hitColor !== 'blanc' &&
      hitColor !== 'demi_sec' &&
      hitColor !== 'liquoreux'
    ) {
      continue;
    }
    if (targetColor === 'rose' && hitColor && hitColor !== 'rose') continue;
    if (
      targetColor === 'liquoreux' &&
      hitColor &&
      hitColor !== 'liquoreux' &&
      hitColor !== 'demi_sec'
    ) {
      continue;
    }
    if (targetColor === 'effervescent' && hitColor && hitColor !== 'effervescent') continue;

    const hitVintageRaw = typeof hit.vintage === 'number' ? hit.vintage : null;
    const hitVintage =
      hitVintageRaw && hitVintageRaw >= 1950 && hitVintageRaw <= 2035 ? hitVintageRaw : null;

    const hitName = String(hit.name ?? '').trim();
    const hitDomain = String(hit.domainName ?? '').trim();
    const obsObj = hit.additionalObservations as { fr?: string; en?: string } | undefined;
    const hitObs = !hitDomain ? String(obsObj?.fr ?? obsObj?.en ?? '').trim() : '';
    const displayTitle = [
      hitName,
      hitDomain && !hitName.includes(hitDomain) ? hitDomain : '',
      hitObs && !hitName.includes(hitObs) ? hitObs : '',
      hitVintage ? String(hitVintage) : '',
    ]
      .filter(Boolean)
      .join(' ')
      .trim();
    if (!displayTitle) continue;

    // Match wine name/cuvée/sugar-level ignoring vintage first
    if (!isCandidateMatchingWine(inputNoYear, displayTitle, pageUrl).matches) continue;

    const isDomainPage = pageUrl.includes('/domaine-');
    const offerUrl =
      isDomainPage && hitVintage && !pageUrl.includes(`/millesime-${hitVintage}`)
        ? `${pageUrl.replace(/\/$/, '')}/millesime-${hitVintage}`
        : pageUrl;

    const offer: WinePriceOffer = {
      domain: 'idealwine.com',
      title: displayTitle.slice(0, 120),
      url: offerUrl,
      priceEur,
      vintage: hitVintage,
    };

    if (!targetYear || hitVintage === targetYear) {
      exact.push(offer);
    } else if (hitVintage !== null) {
      closest.push(offer);
    }
  }

  return { exact, closest };
}

/**
 * Direct source 0: iDealwine public catalog pages (`/fr/acheter-du-vin/domaine-{slug}` + `/recherche-{q}`).
 * Returns both exact-vintage buy/auction unit prices and closest-vintage fallback listings.
 */
async function searchIdealwineOffers(input: WinePriceQueryInput): Promise<PartitionedOffers> {
  const slugs = buildIdealwineDomainSlugs(input).slice(0, 4);
  const targetYear =
    input.millesime && input.millesime >= 1950 && input.millesime <= 2035 ? input.millesime : null;

  const exact: WinePriceOffer[] = [];
  const closest: WinePriceOffer[] = [];

  if (slugs.length > 0) {
    const pages = await Promise.all(
      slugs.map(async (slug): Promise<PartitionedOffers> => {
        const domainUrl = `https://www.idealwine.com/fr/acheter-du-vin/domaine-${slug}`;
        const html = await fetchSafeHtml(domainUrl);
        if (!html) return { exact: [], closest: [] };
        const parsed = parseIdealwineNextDataOffers(html, input, domainUrl);
        if (parsed.exact.length > 0 || !targetYear) return parsed;

        // For large estates (>45 lots), also try exact /millesime-{year} URL
        const hasManyLots = /"nbHits":\s*([5-9]\d|\d{3,})/.test(html);
        if (hasManyLots) {
          const vintageUrl = `${domainUrl}/millesime-${targetYear}`;
          const vHtml = await fetchSafeHtml(vintageUrl);
          if (vHtml) {
            const vParsed = parseIdealwineNextDataOffers(vHtml, input, vintageUrl);
            return {
              exact: [...parsed.exact, ...vParsed.exact],
              closest: [...parsed.closest, ...vParsed.closest],
            };
          }
        }
        return parsed;
      })
    );
    for (const p of pages) {
      exact.push(...p.exact);
      closest.push(...p.closest);
    }
  }

  // Fallback to iDealwine Typesense keyword search page (/fr/acheter-du-vin/recherche-{query})
  // when exact vintage wasn't found in the top 50 lots of /domaine-{slug}.
  if (exact.length === 0) {
    const rawCompact = stripAccentsLower(extractCompactWineQuery(input))
      .replace(/[^a-z0-9\s-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const searchCandidates = new Set<string>();
    if (rawCompact && rawCompact.length >= 4) searchCandidates.add(rawCompact);
    const words = rawCompact.split(' ').filter((w) => w.length >= 3);
    if (words.length >= 4) {
      // Also query last 3 words (typically producer + cuvée) or first 2 + last word
      searchCandidates.add(words.slice(-3).join(' '));
    }

    const searchPages = await Promise.all(
      Array.from(searchCandidates)
        .slice(0, 2)
        .map(async (q): Promise<PartitionedOffers> => {
          const searchUrl = `https://www.idealwine.com/fr/acheter-du-vin/recherche-${encodeURIComponent(q)}`;
          const html = await fetchSafeHtml(searchUrl);
          if (!html) return { exact: [], closest: [] };
          return parseIdealwineNextDataOffers(html, input, searchUrl);
        })
    );
    for (const p of searchPages) {
      exact.push(...p.exact);
      closest.push(...p.closest);
    }
  }

  return { exact, closest };
}

/**
 * Direct source 1: Millésima product page slugs (exact JSON-LD ProductGroup variant price).
 */
async function searchMillesimaDirectPrices(input: WinePriceQueryInput): Promise<WinePriceOffer[]> {
  const fmt = detectFormatBucket(input.formatBouteille);
  const slugName = slugifyWineName(cleanPlocSearchTerm(input.nom));
  const slugProd = slugifyWineName(cleanPlocSearchTerm(input.producteur ?? ''));
  if ((!slugName || slugName.length < 4) && (!slugProd || slugProd.length < 4)) return [];

  const year =
    input.millesime && input.millesime >= 1950 && input.millesime <= 2035 ? input.millesime : null;
  const slugCandidates = new Set<string>();
  const color = normalizeColorTerm(input.couleur);

  const addVariants = (baseSlug: string) => {
    if (!baseSlug || baseSlug.length < 4) return;
    if (year) {
      slugCandidates.add(`${baseSlug}-${year}`);
      if (color === 'blanc' && !baseSlug.includes('blanc')) {
        slugCandidates.add(`${baseSlug}-blanc-${year}`);
      }
    } else {
      slugCandidates.add(baseSlug);
    }
  };

  addVariants(slugName);
  if (slugProd && slugProd !== slugName) {
    addVariants(slugProd);
    if (!slugName.includes(slugProd)) {
      addVariants(`${slugProd}-${slugName}`);
    }
  }
  const compactSlug = slugName.replace(/-/g, '');
  if (year && compactSlug && compactSlug !== slugName && compactSlug.length >= 6) {
    slugCandidates.add(`chateau-${compactSlug}-${year}`);
  }

  const urls = Array.from(slugCandidates)
    .slice(0, 5)
    .map((slug) => `https://www.millesima.fr/${slug}.html`);

  const results = await Promise.all(
    urls.map(async (pageUrl): Promise<WinePriceOffer | null> => {
      const html = await fetchSafeHtml(pageUrl);
      if (!html) return null;
      const extracted = extractStructuredPriceFromHtml(html, fmt, pageUrl);
      if (!extracted) return null;
      if (!isCandidateMatchingWine(input, extracted.title, pageUrl).matches) return null;
      return {
        domain: 'millesima.fr',
        title: extracted.title.slice(0, 120),
        url: pageUrl,
        priceEur: extracted.priceEur,
        vintage: year,
      };
    })
  );

  return results.filter((x): x is WinePriceOffer => x !== null);
}

/**
 * Direct source 2: Comptoir des Millésimes (GA4 embedded JSON + safe vintage-URL-swap + closest vintage capture).
 */
async function searchComptoirDesMillesimesPrices(
  input: WinePriceQueryInput
): Promise<PartitionedOffers> {
  const fmt = detectFormatBucket(input.formatBouteille);
  const baseQuery = extractCompactWineQuery(input);
  const year =
    input.millesime && input.millesime >= 1950 && input.millesime <= 2035 ? input.millesime : null;
  if (!baseQuery) return { exact: [], closest: [] };

  const searchQuery = [baseQuery, fmt === 'magnum' ? 'magnum' : '']
    .filter(Boolean)
    .join(' ')
    .trim();
  const searchUrl = `https://www.comptoirdesmillesimes.com/recherche?controller=search&s=${encodeURIComponent(searchQuery)}`;
  const html = await fetchSafeHtml(searchUrl);
  if (!html) return { exact: [], closest: [] };

  const cardLinks: Array<{ url: string; title: string; normKey: string }> = [];
  const urlByNormTitle = new Map<string, string>();
  const linkRe =
    /<a[^>]+href=["'](https:\/\/www\.comptoirdesmillesimes\.com\/[^"']+\.html)["'][^>]*class=["'][^"']*stretched-link[^"']*["'][^>]*>([^<]+)<\/a>/gi;
  for (const m of html.matchAll(linkRe)) {
    const href = m[1];
    const title = decodeHtmlEntities(m[2]).trim();
    const normKey = stripAccentsLower(title).replace(/[^a-z0-9]+/g, ' ').trim();
    if (!title || !normKey) continue;
    cardLinks.push({ url: href, title, normKey });
    if (!urlByNormTitle.has(normKey)) urlByNormTitle.set(normKey, href);
  }

  const exactHits: Array<WinePriceOffer & { score: number }> = [];
  const closestHits: WinePriceOffer[] = [];
  const inputNoYear: WinePriceQueryInput = { ...input, millesime: null };

  const itemRe = /"item_name"\s*:\s*"((?:\\.|[^"\\])+)"[^{}]{0,400}?"price"\s*:\s*"?([\d.,]+)"?/gi;
  for (const m of html.matchAll(itemRe)) {
    let rawTitle = m[1];
    if (rawTitle.includes('\\')) {
      try {
        rawTitle = JSON.parse(`"${rawTitle}"`);
      } catch {
        continue;
      }
    }
    rawTitle = decodeHtmlEntities(rawTitle).trim();
    if (!rawTitle || rawTitle.length < 5 || rawTitle.includes('\\')) continue;

    const priceEur = parseNumericEuroPrice(m[2]);
    if (priceEur === null) continue;
    const normKey = stripAccentsLower(rawTitle).replace(/[^a-z0-9]+/g, ' ').trim();
    const productUrl = urlByNormTitle.get(normKey) ?? searchUrl;
    const hitVintage = extractVintageYear(rawTitle) ?? extractVintageYear(productUrl);

    const exactMatch = isCandidateMatchingWine(input, rawTitle, productUrl);
    if (exactMatch.matches) {
      exactHits.push({
        domain: 'comptoirdesmillesimes.com',
        title: rawTitle,
        url: productUrl,
        priceEur,
        vintage: hitVintage ?? year,
        score: exactMatch.score,
      });
    } else if (year && hitVintage && isCandidateMatchingWine(inputNoYear, rawTitle, productUrl).matches) {
      closestHits.push({
        domain: 'comptoirdesmillesimes.com',
        title: rawTitle,
        url: productUrl,
        priceEur,
        vintage: hitVintage,
      });
    }
  }

  if (exactHits.length > 0) {
    exactHits.sort((a, b) => b.score - a.score);
    return {
      exact: exactHits.slice(0, 2).map(({ score: _s, ...offer }) => offer),
      closest: closestHits,
    };
  }

  // Safe vintage-URL-swap: find exact same wine in another vintage, swap trailing -YYYY.html -> -targetYear.html
  if (year && cardLinks.length > 0) {
    const swapUrls = new Set<string>();
    for (const card of cardLinks) {
      const mYear = card.url.match(/-((?:19|20)\d{2})\.html$/);
      if (!mYear) continue;
      if (!isCandidateMatchingWine(inputNoYear, card.title, card.url).matches) continue;
      const swapped = card.url.replace(new RegExp(`-${mYear[1]}\\.html$`), `-${year}.html`);
      swapUrls.add(swapped);
      if (swapUrls.size >= 2) break;
    }

    const swappedOffers = await Promise.all(
      Array.from(swapUrls).map(async (pageUrl): Promise<WinePriceOffer | null> => {
        const pageHtml = await fetchSafeHtml(pageUrl);
        if (!pageHtml) return null;
        const extracted = extractStructuredPriceFromHtml(pageHtml, fmt, pageUrl);
        if (!extracted) return null;
        if (!isCandidateMatchingWine(input, extracted.title, pageUrl).matches) return null;
        return {
          domain: 'comptoirdesmillesimes.com',
          title: extracted.title.slice(0, 120),
          url: pageUrl,
          priceEur: extracted.priceEur,
          vintage: year,
        };
      })
    );
    return {
      exact: swappedOffers.filter((x): x is WinePriceOffer => x !== null),
      closest: closestHits,
    };
  }

  return { exact: [], closest: closestHits };
}

/**
 * Direct source 3: Château.net Magento search (strictly matches format suffix e.g. -075 vs -150 vs -300).
 */
async function searchChateaunetPrices(input: WinePriceQueryInput): Promise<WinePriceOffer[]> {
  const fmt = detectFormatBucket(input.formatBouteille);
  const formatCode =
    fmt === 'standard'
      ? '075'
      : fmt === 'magnum'
        ? '150'
        : fmt === 'half'
          ? '037'
          : fmt === 'jeroboam'
            ? '300'
            : '';
  const queryParts = [extractCompactWineQuery(input)];
  if (input.millesime && input.millesime >= 1950 && input.millesime <= 2035) {
    queryParts.push(String(input.millesime));
  }
  if (formatCode) queryParts.push(formatCode);
  const query = queryParts.filter(Boolean).join(' ').trim();
  if (!query) return [];

  const searchUrl = `https://www.chateaunet.com/catalogsearch/result/?q=${encodeURIComponent(query)}`;
  const html = await fetchSafeHtml(searchUrl);
  if (!html) return [];

  const candidates = new Map<string, { url: string; title: string; score: number }>();
  const hrefRe = /href=["'](https:\/\/www\.chateaunet\.com\/[^"'?#]+-\d+-[^"'?#]+)["']/gi;
  for (const m of html.matchAll(hrefRe)) {
    const productUrl = m[1];
    if (hasIncompatibleFormatInUrl(fmt, productUrl)) continue;
    const suffixMatch = productUrl.match(/-(037|050|075|150|300|450|500|600|900|1200|1500)$/);
    if (suffixMatch && formatCode && suffixMatch[1] !== formatCode) continue;

    let slugTitle = '';
    try {
      slugTitle = new URL(productUrl).pathname
        .replace(/^\/+|\/+$/g, '')
        .replace(/-\d+-/, ' ')
        .replace(/-(?:037|050|075|150|300|450|500|600)$/, '')
        .replace(/[-_]+/g, ' ')
        .trim();
    } catch {
      continue;
    }

    const match = isCandidateMatchingWine(input, slugTitle, productUrl);
    if (!match.matches) continue;
    if (!candidates.has(productUrl)) {
      candidates.set(productUrl, { url: productUrl, title: slugTitle, score: match.score });
    }
  }

  const top = Array.from(candidates.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, 2);

  const fetched = await Promise.all(
    top.map(async (c): Promise<WinePriceOffer | null> => {
      const pageHtml = await fetchSafeHtml(c.url);
      if (!pageHtml) return null;
      const extracted = extractStructuredPriceFromHtml(pageHtml, fmt, c.url);
      if (!extracted) return null;
      const finalTitle = extracted.title || c.title;
      if (!isCandidateMatchingWine(input, finalTitle, c.url).matches) return null;
      return {
        domain: 'chateaunet.com',
        title: finalTitle.slice(0, 120),
        url: c.url,
        priceEur: extracted.priceEur,
        vintage: input.millesime ?? extractVintageYear(c.url),
      };
    })
  );

  return fetched.filter((x): x is WinePriceOffer => x !== null);
}

/**
 * Pure helper for Shopify `/products/{handle}.js` variant arrays.
 * Extracts the exact single-bottle EUR price (or divides verified pack-of-N variants cleanly),
 * rejecting incompatible bottle formats (e.g. Magnum when looking for 75cl).
 */
export function extractShopifySingleBottlePrice(
  variants: Array<{ title?: string; price?: number | string }>,
  targetFormat: BottleFormatBucket = 'standard'
): number | null {
  if (!Array.isArray(variants) || variants.length === 0) return null;

  const singleBottlePrices: number[] = [];
  const perBottleFromPackPrices: number[] = [];

  for (const v of variants) {
    const vTitle = String(v.title ?? '').trim();
    const vLower = stripAccentsLower(vTitle);
    const rawNum = typeof v.price === 'number' ? v.price : Number.parseFloat(String(v.price ?? ''));
    if (!Number.isFinite(rawNum) || rawNum <= 0) continue;
    // Shopify product.js returns cents (integer), whereas some feeds return decimal EUR
    const eurTotal = Number.isInteger(v.price) && rawNum >= 300 ? rawNum / 100 : rawNum;

    if (
      targetFormat === 'standard' &&
      (/magnum|150\s*cl|1[.,]5\s*l|jeroboam|300\s*cl|37[.,]5\s*cl|375\s*ml|\bdemi\b/.test(vLower))
    ) {
      continue;
    }
    if (targetFormat === 'magnum' && !/magnum|150\s*cl|1[.,]5\s*l/.test(vLower)) {
      continue;
    }

    const packMatch =
      vLower.match(/(?:^|\b)(?:par|caisse\s*(?:de)?|carton\s*(?:de)?|lot\s*(?:de)?|coffret\s*(?:de)?)\s*(2|3|4|5|6|12|18|24)\b/) ??
      vLower.match(/\b(2|3|4|5|6|12|18|24)\s*[x×]\s*(?:75|37[.,]5|150)\b/) ??
      vLower.match(/\b(2|3|4|5|6|12)\s*(?:bouteilles?|cols?|flacons?)\b/);

    if (packMatch) {
      const count = Number.parseInt(packMatch[1], 10);
      if (count >= 2 && count <= 24) {
        const unit = parseNumericEuroPrice(eurTotal / count);
        if (unit !== null) perBottleFromPackPrices.push(unit);
      }
      continue;
    }

    const single = parseNumericEuroPrice(eurTotal);
    if (single !== null) singleBottlePrices.push(single);
  }

  if (singleBottlePrices.length > 0) {
    return Math.min(...singleBottlePrices);
  }
  if (perBottleFromPackPrices.length > 0) {
    return Math.min(...perBottleFromPackPrices);
  }
  return null;
}

/**
 * Direct source 4: French Shopify cavistes via /search/suggest.json + /products/{handle}.js pack verification.
 */
async function searchShopifyCavistesForPrices(
  input: WinePriceQueryInput,
  overrideQuery?: string
): Promise<PartitionedOffers> {
  const baseQuery = overrideQuery ?? extractCompactWineQuery(input);
  const year =
    input.millesime && input.millesime >= 1950 && input.millesime <= 2035 ? input.millesime : null;
  const q = overrideQuery ? overrideQuery.trim() : baseQuery + (year ? ` ${year}` : '');
  if (!q.trim()) return { exact: [], closest: [] };

  const fmt = detectFormatBucket(input.formatBouteille);
  const inputNoYear: WinePriceQueryInput = { ...input, millesime: null };

  const tasks = FRENCH_SHOPIFY_CAVISTES.map(async (base): Promise<PartitionedOffers> => {
    const domain = extractDomain(base);
    if ((shopifyCooldownUntil.get(domain) ?? 0) > Date.now()) {
      return { exact: [], closest: [] };
    }
    try {
      const url = `${base}/search/suggest.json?q=${encodeURIComponent(q)}&resources[type]=product&resources[limit]=6`;
      const res = await fetch(url, {
        headers: { 'User-Agent': SEARCH_UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(4500),
      });
      if (res.status === 429) {
        shopifyCooldownUntil.set(domain, Date.now() + 25_000);
        return { exact: [], closest: [] };
      }
      if (!res.ok) return { exact: [], closest: [] };
      const json = (await res.json()) as {
        resources?: {
          results?: {
            products?: Array<{ title?: string; vendor?: string; handle?: string; price?: string | number; url?: string }>;
          };
        };
      };
      const products = json?.resources?.results?.products ?? [];
      const exact: WinePriceOffer[] = [];
      const closest: WinePriceOffer[] = [];

      for (const prod of products) {
        const rawTitle = decodeHtmlEntities(String(prod.title ?? ''));
        const vendor = decodeHtmlEntities(String(prod.vendor ?? '')).trim();
        const relUrl = String(prod.url ?? '').split('?')[0];
        if (!rawTitle || !relUrl) continue;
        const fullUrl = relUrl.startsWith('http') ? relUrl : `${base}${relUrl}`;
        const suggestPrice = parseNumericEuroPrice(prod.price);
        if (suggestPrice === null) continue;

        const matchTitle =
          vendor && !stripAccentsLower(rawTitle).includes(stripAccentsLower(vendor))
            ? `${rawTitle} ${vendor}`
            : rawTitle;
        const hitVintage = extractVintageYear(matchTitle) ?? extractVintageYear(fullUrl);
        const isExact = isCandidateMatchingWine(input, matchTitle, fullUrl).matches;
        const isClosest =
          !isExact &&
          Boolean(year && hitVintage && isCandidateMatchingWine(inputNoYear, matchTitle, fullUrl).matches);
        if (!isExact && !isClosest) continue;

        // Verify /products/{handle}.js for pack-of-N variants (especially millesimes.com & cavissima.com)
        let verifiedPriceEur: number | null = suggestPrice;
        const handleMatch = relUrl.match(/\/products\/([^/?#]+)/);
        const handle = prod.handle || handleMatch?.[1];
        const mustVerifyPack =
          SHOPIFY_MULTIPACK_HEAVY_DOMAINS.has(domain) || suggestPrice >= 90;

        if (handle && mustVerifyPack) {
          try {
            const pRes = await fetch(`${base}/products/${handle}.js`, {
              headers: { 'User-Agent': SEARCH_UA, Accept: 'application/json' },
              signal: AbortSignal.timeout(4000),
            });
            if (pRes.status === 429) {
              shopifyCooldownUntil.set(domain, Date.now() + 25_000);
              if (SHOPIFY_MULTIPACK_HEAVY_DOMAINS.has(domain)) verifiedPriceEur = null;
            } else if (pRes.ok) {
              const pJson = (await pRes.json()) as {
                variants?: Array<{ title?: string; price?: number | string }>;
              };
              const singleEur = extractShopifySingleBottlePrice(pJson.variants ?? [], fmt);
              verifiedPriceEur = singleEur;
            } else if (SHOPIFY_MULTIPACK_HEAVY_DOMAINS.has(domain)) {
              verifiedPriceEur = null;
            }
          } catch {
            if (SHOPIFY_MULTIPACK_HEAVY_DOMAINS.has(domain)) verifiedPriceEur = null;
          }
        }

        if (verifiedPriceEur === null) continue;

        const offer: WinePriceOffer = {
          domain: extractDomain(fullUrl),
          title: matchTitle.slice(0, 120),
          url: fullUrl,
          priceEur: verifiedPriceEur,
          vintage: hitVintage ?? (isExact ? year : null),
        };
        if (isExact) exact.push(offer);
        else closest.push(offer);
      }
      return { exact, closest };
    } catch {
      return { exact: [], closest: [] };
    }
  });

  const settled = await Promise.all(tasks);
  const exact: WinePriceOffer[] = [];
  const closest: WinePriceOffer[] = [];
  for (const s of settled) {
    exact.push(...s.exact);
    closest.push(...s.closest);
  }
  return { exact, closest };
}

async function searchDuckDuckGoLinks(
  query: string
): Promise<Array<{ url: string; title: string; snippet: string }>> {
  const execute = async () => {
    const now = Date.now();
    if (now < ddgCooldownUntil) return [];
    const waitMs = Math.max(0, DDG_MIN_INTERVAL_MS - (now - ddgLastRequestAt));
    if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
    ddgLastRequestAt = Date.now();

    try {
      const url = `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`;
      const res = await fetch(url, {
        headers: {
          'User-Agent': SEARCH_UA,
          'Accept-Language': 'fr-FR,fr;q=0.9',
        },
        signal: AbortSignal.timeout(6500),
      });
      if (res.status === 429 || res.status === 202 || res.status === 503) {
        ddgCooldownUntil = Date.now() + 20_000;
        return [];
      }
      if (!res.ok) return [];
      const html = await res.text();
      if (!html.includes('result-link') && /anomaly|captcha|are you a robot/i.test(html)) {
        ddgCooldownUntil = Date.now() + 20_000;
        return [];
      }

      const items: Array<{ url: string; title: string; snippet: string }> = [];
      const seen = new Set<string>();
      const linkRe = /<a[^>]+href=["']([^"']+)["'][^>]+class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/gi;
      const snips = [...html.matchAll(/class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/gi)];
      let idx = 0;
      for (const m of html.matchAll(linkRe)) {
        let href = m[1];
        const uddg = href.match(/uddg=([^&]+)/);
        if (uddg) {
          try {
            href = decodeURIComponent(uddg[1]);
          } catch {
            // leave as is
          }
        }
        const title = decodeHtmlEntities(m[2].replace(/<[^>]+>/g, ''));
        const snippet = decodeHtmlEntities((snips[idx]?.[1] ?? '').replace(/<[^>]+>/g, ''));
        idx++;
        if (!/^https?:\/\//i.test(href) || seen.has(href)) continue;
        seen.add(href);
        items.push({ url: href, title, snippet });
      }
      return items;
    } catch {
      return [];
    }
  };

  const p = ddgQueue.then(execute, execute);
  ddgQueue = p.catch(() => {});
  return p;
}

function finalizeEstimate(
  input: WinePriceQueryInput,
  offers: WinePriceOffer[],
  matchKind: 'exact' | 'closest_vintage',
  matchedVintage?: number | null
): WinePriceEstimateResult | null {
  const summary = computeRobustPriceSummary(offers);
  if (!summary) return null;

  const primaryOffer = [...summary.filtered].sort(
    (a, b) => Math.abs(a.priceEur - summary.priceEur) - Math.abs(b.priceEur - summary.priceEur)
  )[0];

  let sourceLabel: string;
  if (matchKind === 'closest_vintage' && matchedVintage) {
    sourceLabel =
      summary.filtered.length > 1
        ? `${summary.filtered.length} offres · mill. ${matchedVintage} (${primaryOffer.domain})`
        : `${primaryOffer.domain} (mill. ${matchedVintage})`;
  } else {
    sourceLabel =
      summary.filtered.length > 1
        ? `${summary.filtered.length} cavistes (médiane · ${primaryOffer.domain})`
        : primaryOffer.domain;
  }

  return {
    idVin: input.idVin,
    priceEur: summary.priceEur,
    lowEur: summary.lowEur,
    highEur: summary.highEur,
    offerCount: summary.filtered.length,
    sourceLabel,
    sourceUrl: primaryOffer.url,
    offers: summary.filtered,
    checkedAt: new Date().toISOString(),
    matchKind,
    matchedVintage: matchedVintage ?? input.millesime ?? null,
  };
}

/**
 * Selects the best closest-vintage fallback offers (within ±8 years of target vintage),
 * deduplicated by domain, preferring the single nearest vintage year.
 */
export function selectClosestVintageOffers(
  targetVintage: number | null,
  candidates: WinePriceOffer[]
): { offers: WinePriceOffer[]; vintage: number } | null {
  if (!targetVintage || candidates.length === 0) return null;
  const withVintage = candidates.filter(
    (c): c is WinePriceOffer & { vintage: number } =>
      typeof c.vintage === 'number' &&
      c.vintage >= 1950 &&
      c.vintage <= 2035 &&
      Math.abs(c.vintage - targetVintage) <= 8
  );
  if (withVintage.length === 0) return null;

  // Group by vintage year and pick the vintage with smallest distance (tie-break: more offers / iDealwine / newer)
  const byVintage = new Map<number, WinePriceOffer[]>();
  for (const c of withVintage) {
    const arr = byVintage.get(c.vintage) ?? [];
    if (!arr.some((x) => x.domain === c.domain)) arr.push(c);
    byVintage.set(c.vintage, arr);
  }

  const bestEntry = [...byVintage.entries()].sort(([vA, arrA], [vB, arrB]) => {
    const dA = Math.abs(vA - targetVintage);
    const dB = Math.abs(vB - targetVintage);
    if (dA !== dB) return dA - dB;
    const idealA = arrA.some((o) => o.domain === 'idealwine.com') ? 1 : 0;
    const idealB = arrB.some((o) => o.domain === 'idealwine.com') ? 1 : 0;
    if (idealB !== idealA) return idealB - idealA;
    if (arrB.length !== arrA.length) return arrB.length - arrA.length;
    return vB - vA;
  })[0];

  if (!bestEntry) return null;
  return { vintage: bestEntry[0], offers: bestEntry[1] };
}

export async function findWineMarketPrice(
  input: WinePriceQueryInput
): Promise<WinePriceEstimateResult | null> {
  const searchQuery = buildPriceSearchQuery(input);
  if (!searchQuery) return null;
  const fmt = detectFormatBucket(input.formatBouteille);
  const targetYear =
    input.millesime && input.millesime >= 1950 && input.millesime <= 2035 ? input.millesime : null;

  // Step 1: Query iDealwine + Millésima + Comptoir des Millésimes + Château.net + 9 French Shopify cavistes in parallel
  const [idealwineRes, millesimaOffers, comptoirRes, chateaunetOffers, shopifyRes] =
    await Promise.all([
      searchIdealwineOffers(input),
      searchMillesimaDirectPrices(input),
      searchComptoirDesMillesimesPrices(input),
      searchChateaunetPrices(input),
      searchShopifyCavistesForPrices(input),
    ]);

  const exactByDomain = new Map<string, WinePriceOffer>();
  const addExact = (off: WinePriceOffer) => {
    if (!exactByDomain.has(off.domain)) exactByDomain.set(off.domain, off);
  };

  for (const off of [
    ...millesimaOffers,
    ...comptoirRes.exact,
    ...chateaunetOffers,
    ...idealwineRes.exact,
    ...shopifyRes.exact,
  ]) {
    addExact(off);
  }

  const closestPool: WinePriceOffer[] = [
    ...idealwineRes.closest,
    ...comptoirRes.closest,
    ...shopifyRes.closest,
  ];

  // Step 2: If fewer than 2 exact offers, search French retail web via DuckDuckGo Lite
  if (exactByDomain.size < 2) {
    const ddgLinks = await searchDuckDuckGoLinks(`${searchQuery} prix euro`);
    const rankedLinks: Array<{ url: string; title: string; domain: string; score: number }> = [];
    for (const item of ddgLinks) {
      const domain = extractDomain(item.url);
      if (!domain || isSkippedDomain(domain) || exactByDomain.has(domain)) continue;
      const match = isCandidateMatchingWine(input, item.title, item.url);
      if (!match.matches) continue;
      rankedLinks.push({ url: item.url, title: item.title, domain, score: match.score });
    }
    rankedLinks.sort((a, b) => b.score - a.score);

    const fetchResults = await Promise.all(
      rankedLinks.slice(0, 6).map(async (link): Promise<WinePriceOffer | null> => {
        const html = await fetchSafeHtml(link.url);
        if (!html) return null;
        const extracted = extractStructuredPriceFromHtml(html, fmt, link.url);
        if (!extracted) return null;
        const finalTitle = extracted.title || link.title;
        if (!isCandidateMatchingWine(input, finalTitle, link.url).matches) return null;
        return {
          domain: link.domain,
          title: finalTitle.slice(0, 120),
          url: link.url,
          priceEur: extracted.priceEur,
          vintage: targetYear,
        };
      })
    );

    for (const off of fetchResults) {
      if (off) addExact(off);
    }
  }

  if (exactByDomain.size > 0) {
    return finalizeEstimate(input, Array.from(exactByDomain.values()), 'exact', targetYear);
  }

  // Step 3: Deep retail fallback without vintage year on Shopify cavistes (finds current-vintage retail listings)
  if (closestPool.length === 0) {
    const compactNoYear = extractCompactWineQuery(input);
    const broadShopify = await searchShopifyCavistesForPrices(input, compactNoYear);
    for (const off of broadShopify.exact) addExact(off);
    closestPool.push(...broadShopify.closest);
    if (exactByDomain.size > 0) {
      return finalizeEstimate(input, Array.from(exactByDomain.values()), 'exact', targetYear);
    }
  }

  // Step 4: Return the closest available vintage from iDealwine or live French retail shops (clearly labeled!)
  const bestClosest = selectClosestVintageOffers(targetYear, closestPool);
  if (bestClosest) {
    return finalizeEstimate(
      input,
      bestClosest.offers,
      'closest_vintage',
      bestClosest.vintage
    );
  }

  return null;
}
