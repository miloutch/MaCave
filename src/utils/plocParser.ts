import type {
  CellarData,
  CellarSlot,
  CellarZone,
  ImportMode,
  ImportSummary,
  MaturityStatus,
  Producer,
  UnplacedBottle,
  Wine,
  WineColor,
} from '../types/cellar';

/**
 * Decode raw CSV bytes accurately across UTF-16 LE/BE, UTF-8 (with or without BOM),
 * and Windows-1252 / ISO-8859-1 (common in French Excel / PLOC exports).
 */
export function decodeCsvBytes(buffer: ArrayBuffer): { text: string; encoding: string } {
  const bytes = new Uint8Array(buffer);
  if (bytes.length === 0) return { text: '', encoding: 'UTF-8' };

  // UTF-8 BOM
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return {
      text: new TextDecoder('utf-8').decode(bytes.subarray(3)),
      encoding: 'UTF-8 (BOM)',
    };
  }
  // UTF-16 LE BOM
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return {
      text: new TextDecoder('utf-16le').decode(bytes.subarray(2)),
      encoding: 'UTF-16 LE',
    };
  }
  // UTF-16 BE BOM
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return {
      text: new TextDecoder('utf-16be').decode(bytes.subarray(2)),
      encoding: 'UTF-16 BE',
    };
  }

  // Try strict UTF-8 first
  try {
    const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text: repairMojibakeText(utf8), encoding: 'UTF-8' };
  } catch {
    // Fall back to Windows-1252 (superset of ISO-8859-1 used by French Excel & PLOC)
    try {
      const win = new TextDecoder('windows-1252').decode(bytes);
      return { text: repairMojibakeText(win), encoding: 'Windows-1252' };
    } catch {
      const latin1 = new TextDecoder('iso-8859-1').decode(bytes);
      return { text: repairMojibakeText(latin1), encoding: 'ISO-8859-1' };
    }
  }
}

type ReplacementSpec = string | ((match: string) => string);

const CORRUPTED_CHAR_RE_SRC = '[\\uFFFD\\u2019]';

function matchCase(source: string, target: string): string {
  if (!source) return target;
  const letters = source.replace(/[^a-zA-ZÀ-ÿ]/g, '');
  if (letters.length > 1 && letters === letters.toUpperCase()) {
    return target.toUpperCase();
  }
  if (source[0] === source[0].toUpperCase() && source[0] !== source[0].toLowerCase()) {
    return target[0].toUpperCase() + target.slice(1);
  }
  return target;
}

const FRENCH_WINE_REPLACEMENT_FIXES: Array<[RegExp, ReplacementSpec]> = [
  [new RegExp(`\\b(?:Cht|Ch)${CORRUPTED_CHAR_RE_SRC}t?eau\\b`, 'gi'), (m) => matchCase(m, 'château')],
  [new RegExp(`\\bCht${CORRUPTED_CHAR_RE_SRC}au\\b`, 'gi'), (m) => matchCase(m, 'château')],
  [new RegExp(`\\bCh${CORRUPTED_CHAR_RE_SRC}teauneuf\\b`, 'gi'), (m) => matchCase(m, 'châteauneuf')],
  [new RegExp(`Saint-${CORRUPTED_CHAR_RE_SRC}milion`, 'gi'), (m) => (m === m.toUpperCase() ? 'SAINT-ÉMILION' : 'Saint-Émilion')],
  [new RegExp(`Saint-Est${CORRUPTED_CHAR_RE_SRC}phe`, 'gi'), (m) => (m === m.toUpperCase() ? 'SAINT-ESTÈPHE' : 'Saint-Estèphe')],
  [new RegExp(`\\bM${CORRUPTED_CHAR_RE_SRC}doc\\b`, 'gi'), (m) => matchCase(m, 'médoc')],
  [new RegExp(`Pessac-L${CORRUPTED_CHAR_RE_SRC}ognan`, 'gi'), (m) => (m === m.toUpperCase() ? 'PESSAC-LÉOGNAN' : 'Pessac-Léognan')],
  [new RegExp(`\\bRh${CORRUPTED_CHAR_RE_SRC}ne\\b`, 'gi'), (m) => matchCase(m, 'rhône')],
  [new RegExp(`\\bC${CORRUPTED_CHAR_RE_SRC}tes\\b`, 'gi'), (m) => matchCase(m, 'côtes')],
  [new RegExp(`\\bC${CORRUPTED_CHAR_RE_SRC}te\\b`, 'gi'), (m) => matchCase(m, 'côte')],
  [new RegExp(`\\bRos${CORRUPTED_CHAR_RE_SRC}(?=$|[^a-zA-ZÀ-ÿ])`, 'gi'), (m) => matchCase(m, 'rosé')],
  [new RegExp(`\\bCr${CORRUPTED_CHAR_RE_SRC}mant\\b`, 'gi'), (m) => matchCase(m, 'crémant')],
  [new RegExp(`\\bCuv${CORRUPTED_CHAR_RE_SRC}e?(?=$|[^a-zA-ZÀ-ÿ])`, 'gi'), (m) => matchCase(m, 'cuvée')],
  [new RegExp(`\\bApog${CORRUPTED_CHAR_RE_SRC}e\\b`, 'gi'), (m) => matchCase(m, 'apogée')],
  [new RegExp(`\\bMill${CORRUPTED_CHAR_RE_SRC}sime`, 'gi'), (m) => matchCase(m, 'millésime')],
  [new RegExp(`\\bR${CORRUPTED_CHAR_RE_SRC}gion`, 'gi'), (m) => matchCase(m, 'région')],
  [new RegExp(`\\bC${CORRUPTED_CHAR_RE_SRC}page`, 'gi'), (m) => matchCase(m, 'cépage')],
  [new RegExp(`\\bDegr${CORRUPTED_CHAR_RE_SRC}(?=$|[^a-zA-ZÀ-ÿ])`, 'gi'), (m) => matchCase(m, 'degré')],
  [new RegExp(`\\bR${CORRUPTED_CHAR_RE_SRC}f${CORRUPTED_CHAR_RE_SRC}rence`, 'gi'), (m) => matchCase(m, 'référence')],
  [new RegExp(`\\bCompl${CORRUPTED_CHAR_RE_SRC}ment`, 'gi'), (m) => matchCase(m, 'complément')],
  [new RegExp(`\\bT${CORRUPTED_CHAR_RE_SRC}l${CORRUPTED_CHAR_RE_SRC}phone`, 'gi'), (m) => matchCase(m, 'téléphone')],
  [/\bT\uFFFD de service/gi, 'T° de service'],
  [new RegExp(`\\bS${CORRUPTED_CHAR_RE_SRC}gla\\b`, 'gi'), (m) => matchCase(m, 'ségla')],
  [new RegExp(`\\bR${CORRUPTED_CHAR_RE_SRC}serve\\b`, 'gi'), (m) => matchCase(m, 'réserve')],
  [new RegExp(`\\bS${CORRUPTED_CHAR_RE_SRC}lection`, 'gi'), (m) => matchCase(m, 'sélection')],
  [/Grand Cr\uFFFD/gi, 'Grand Cru'],
  [new RegExp(`\\bPremi${CORRUPTED_CHAR_RE_SRC}re\\b`, 'gi'), (m) => matchCase(m, 'première')],
  [new RegExp(`\\bDerri${CORRUPTED_CHAR_RE_SRC}re\\b`, 'gi'), (m) => matchCase(m, 'derrière')],
  [new RegExp(`\\bRivi${CORRUPTED_CHAR_RE_SRC}re\\b`, 'gi'), (m) => matchCase(m, 'rivière')],
  [new RegExp(`\\bLumi${CORRUPTED_CHAR_RE_SRC}re\\b`, 'gi'), (m) => matchCase(m, 'lumière')],
  [new RegExp(`\\bP${CORRUPTED_CHAR_RE_SRC}re\\b`, 'gi'), (m) => matchCase(m, 'père')],
  [new RegExp(`\\bM${CORRUPTED_CHAR_RE_SRC}re\\b`, 'gi'), (m) => matchCase(m, 'mère')],
  [new RegExp(`\\bFr${CORRUPTED_CHAR_RE_SRC}res?\\b`, 'gi'), (m) => matchCase(m, m.toLowerCase().endsWith('s') ? 'frères' : 'frère')],
  [new RegExp(`\\bCh${CORRUPTED_CHAR_RE_SRC}ne\\b`, 'gi'), (m) => matchCase(m, 'chêne')],
  [/\bMontr\uFFFD/gi, (m) => matchCase(m, 'montré')],
  [/\bTonner\uFFFD/gi, (m) => matchCase(m, 'tonnerre')],
  [new RegExp(`\\bBr${CORRUPTED_CHAR_RE_SRC}l${CORRUPTED_CHAR_RE_SRC}`, 'gi'), (m) => matchCase(m, 'brûlé')],
  [new RegExp(`\\bVall${CORRUPTED_CHAR_RE_SRC}e\\b`, 'gi'), (m) => matchCase(m, 'vallée')],
  [/\bBourg\uFFFDgne\b/gi, (m) => matchCase(m, 'bourgogne')],
  [new RegExp(`\\bM${CORRUPTED_CHAR_RE_SRC}con\\b`, 'gi'), (m) => matchCase(m, 'mâcon')],
  [new RegExp(`\\b(?:E|${CORRUPTED_CHAR_RE_SRC})ch${CORRUPTED_CHAR_RE_SRC}zeaux\\b`, 'gi'), (m) => matchCase(m, 'échézeaux')],
  [new RegExp(`\\bLa T${CORRUPTED_CHAR_RE_SRC}che\\b`, 'gi'), (m) => (m === m.toUpperCase() ? 'LA TÂCHE' : 'La Tâche')],
  [new RegExp(`\\bS${CORRUPTED_CHAR_RE_SRC}millon\\b`, 'gi'), (m) => matchCase(m, 'sémillon')],
  [new RegExp(`\\bMourv${CORRUPTED_CHAR_RE_SRC}dre\\b`, 'gi'), (m) => matchCase(m, 'mourvèdre')],
  [new RegExp(`\\bGew${CORRUPTED_CHAR_RE_SRC}rztraminer\\b`, 'gi'), (m) => matchCase(m, 'gewürztraminer')],
  // Common French winemaker first names & terms often affected by lost UTF-8 bytes
  [new RegExp(`\\bB${CORRUPTED_CHAR_RE_SRC}n${CORRUPTED_CHAR_RE_SRC}dicte\\b`, 'gi'), (m) => matchCase(m, 'bénédicte')],
  [new RegExp(`\\bSt${CORRUPTED_CHAR_RE_SRC}phane\\b`, 'gi'), (m) => matchCase(m, 'stéphane')],
  [new RegExp(`\\bFr${CORRUPTED_CHAR_RE_SRC}d${CORRUPTED_CHAR_RE_SRC}ric\\b`, 'gi'), (m) => matchCase(m, 'frédéric')],
  [new RegExp(`\\bS${CORRUPTED_CHAR_RE_SRC}bastien\\b`, 'gi'), (m) => matchCase(m, 'sébastien')],
  [new RegExp(`\\bJ${CORRUPTED_CHAR_RE_SRC}r${CORRUPTED_CHAR_RE_SRC}me\\b`, 'gi'), (m) => matchCase(m, 'jérôme')],
  [new RegExp(`\\bH${CORRUPTED_CHAR_RE_SRC}l${CORRUPTED_CHAR_RE_SRC}ne\\b`, 'gi'), (m) => matchCase(m, 'hélène')],
  [new RegExp(`\\bVal${CORRUPTED_CHAR_RE_SRC}rie\\b`, 'gi'), (m) => matchCase(m, 'valérie')],
  [new RegExp(`\\bCl${CORRUPTED_CHAR_RE_SRC}ment\\b`, 'gi'), (m) => matchCase(m, 'clément')],
  [new RegExp(`\\bC${CORRUPTED_CHAR_RE_SRC}line\\b`, 'gi'), (m) => matchCase(m, 'céline')],
  [new RegExp(`\\bG${CORRUPTED_CHAR_RE_SRC}rard\\b`, 'gi'), (m) => matchCase(m, 'gérard')],
  [new RegExp(`\\bAm${CORRUPTED_CHAR_RE_SRC}lie\\b`, 'gi'), (m) => matchCase(m, 'amélie')],
  [new RegExp(`\\bAur${CORRUPTED_CHAR_RE_SRC}lien?\\b`, 'gi'), (m) => matchCase(m, m.toLowerCase().endsWith('n') ? 'aurélien' : 'aurélie')],
  [new RegExp(`\\bV${CORRUPTED_CHAR_RE_SRC}ronique\\b`, 'gi'), (m) => matchCase(m, 'véronique')],
  [new RegExp(`\\bB${CORRUPTED_CHAR_RE_SRC}atrice\\b`, 'gi'), (m) => matchCase(m, 'béatrice')],
  [new RegExp(`\\bR${CORRUPTED_CHAR_RE_SRC}mi\\b`, 'gi'), (m) => matchCase(m, 'rémi')],
  [new RegExp(`\\bR${CORRUPTED_CHAR_RE_SRC}my\\b`, 'gi'), (m) => matchCase(m, 'rémy')],
  [new RegExp(`\\bL${CORRUPTED_CHAR_RE_SRC}o\\b`, 'gi'), (m) => matchCase(m, 'léo')],
  [new RegExp(`\\bTh${CORRUPTED_CHAR_RE_SRC}o\\b`, 'gi'), (m) => matchCase(m, 'théo')],
  [new RegExp(`\\bAndr${CORRUPTED_CHAR_RE_SRC}(?=$|[^a-zA-ZÀ-ÿ])`, 'gi'), (m) => matchCase(m, 'andré')],
  [new RegExp(`\\bRen${CORRUPTED_CHAR_RE_SRC}(?=$|[^a-zA-ZÀ-ÿ])`, 'gi'), (m) => matchCase(m, 'rené')],
  [new RegExp(`\\bAim${CORRUPTED_CHAR_RE_SRC}(?=$|[^a-zA-ZÀ-ÿ])`, 'gi'), (m) => matchCase(m, 'aimé')],
  [new RegExp(`\\bF${CORRUPTED_CHAR_RE_SRC}lix\\b`, 'gi'), (m) => matchCase(m, 'félix')],
  [new RegExp(`\\bN${CORRUPTED_CHAR_RE_SRC}gociant`, 'gi'), (m) => matchCase(m, 'négociant')],
  [new RegExp(`\\bR${CORRUPTED_CHAR_RE_SRC}coltant`, 'gi'), (m) => matchCase(m, 'récoltant')],
  [new RegExp(`\\bPropri${CORRUPTED_CHAR_RE_SRC}taire`, 'gi'), (m) => matchCase(m, 'propriétaire')],
  [new RegExp(`\\bH${CORRUPTED_CHAR_RE_SRC}ritier`, 'gi'), (m) => matchCase(m, 'héritier')],
  [new RegExp(`\\bM${CORRUPTED_CHAR_RE_SRC}daille`, 'gi'), (m) => matchCase(m, 'médaille')],
  [new RegExp(`\\bD${CORRUPTED_CHAR_RE_SRC}gustation`, 'gi'), (m) => matchCase(m, 'dégustation')],
  [new RegExp(`\\bD${CORRUPTED_CHAR_RE_SRC}couverte`, 'gi'), (m) => matchCase(m, 'découverte')],
  [new RegExp(`\\bG${CORRUPTED_CHAR_RE_SRC}n${CORRUPTED_CHAR_RE_SRC}ration`, 'gi'), (m) => matchCase(m, 'génération')],
  [new RegExp(`\\bG${CORRUPTED_CHAR_RE_SRC}n${CORRUPTED_CHAR_RE_SRC}ral`, 'gi'), (m) => matchCase(m, 'général')],
  [new RegExp(`\\bP${CORRUPTED_CHAR_RE_SRC}tillant`, 'gi'), (m) => matchCase(m, 'pétillant')],
  [new RegExp(`\\bL${CORRUPTED_CHAR_RE_SRC}ger\\b`, 'gi'), (m) => matchCase(m, 'léger')],
  [new RegExp(`\\bS${CORRUPTED_CHAR_RE_SRC}ve\\b`, 'gi'), (m) => matchCase(m, 'sève')],
  [new RegExp(`\\bTr${CORRUPTED_CHAR_RE_SRC}s\\b`, 'gi'), (m) => matchCase(m, 'très')],
  [new RegExp(`\\bAr${CORRUPTED_CHAR_RE_SRC}me`, 'gi'), (m) => matchCase(m, 'arôme')],
  [/(\d)\s*\uFFFD\s*C\b/g, '$1°C'],
  [/\bT\uFFFD\b/g, 'T°'],
];

const UNCONDITIONAL_APOSTROPHE_PREFIXES = new Set([
  'o', 'mc', 'mac', 'sant', 'dell', 'all', 'ca', 'dall', 'nell', 'sull', 'degl', 'grand', 'prud',
]);

const FRENCH_ELISION_PREFIXES = new Set([
  'd', 'l', 'j', 'n', 's', 'c', 't', 'm', 'qu', 'jusqu', 'puisqu', 'lorsqu', 'presqu', 'quelqu', 'entr', 'aujourd',
]);

const ENGLISH_CONTRACTION_WORDS = new Set([
  'don’t', 'isn’t', 'can’t', 'won’t', 'didn’t', 'doesn’t', 'haven’t', 'hasn’t', 'aren’t', 'wasn’t',
  'weren’t', 'wouldn’t', 'couldn’t', 'shouldn’t', 'i’m', 'it’s', 'you’re', 'we’re', 'they’re',
  'that’s', 'let’s', 'he’s', 'she’s', 'who’s', 'what’s', 'there’s',
]);

const VOWEL_OR_MUTE_H_RE = /^[aeiouyàâäéèêëîïôöùûüœæh]/i;
const LETTER_UPPER_RE = /^[A-ZÀ-Ÿ]$/;

function shouldKeepApostrophe(prefix: string, after: string, fullWordLower: string): boolean {
  const pLow = prefix.toLowerCase();
  if (ENGLISH_CONTRACTION_WORDS.has(fullWordLower)) return true;
  if (after.toLowerCase() === 's') return true; // possessive e.g. Sotheby’s, King’s
  if (UNCONDITIONAL_APOSTROPHE_PREFIXES.has(pLow)) return true;
  if (FRENCH_ELISION_PREFIXES.has(pLow) && VOWEL_OR_MUTE_H_RE.test(after)) return true;
  return false;
}

/**
 * Repair U+FFFD or previously corrupted U+2019 (’) inside words where "é" was lost
 * (e.g. "B’n’dicte" -> "Bénédicte", "St’phane" -> "Stéphane"), while preserving valid
 * French elisions (d’Issan, l’Arlot, c’est, d’Yquem), Irish/Italian prefixes (O’Neill,
 * Sant’Angelo, Ca’ dei Frati), and possessives (Sotheby’s).
 */
function repairInlineCorruptedAccent(text: string): string {
  return text.replace(/[a-zA-ZÀ-ÿ\uFFFD]+[’\uFFFD][a-zA-ZÀ-ÿ’\uFFFD]*/g, (word) => {
    const wordLower = word.toLowerCase().replace(/\uFFFD/g, '’');
    let out = '';
    for (let i = 0; i < word.length; i++) {
      const ch = word[i];
      if (ch !== '’' && ch !== '\uFFFD') {
        out += ch;
        continue;
      }
      const prefix = out;
      const after = word.slice(i + 1);
      if (!prefix) {
        out += ch === '\uFFFD' ? 'É' : ch;
        continue;
      }
      if (!after) {
        // Trailing U+FFFD after a letter is almost always "é" (e.g. "Andr" -> "André");
        // leave trailing U+2019 alone unless matched by the word dictionary above.
        out += ch === '\uFFFD' ? 'é' : ch;
        continue;
      }
      if (shouldKeepApostrophe(prefix, after, wordLower)) {
        out += '’';
        continue;
      }
      const prevChar = prefix[prefix.length - 1];
      const nextChar = after[0];
      const isUpperContext = LETTER_UPPER_RE.test(prevChar) && LETTER_UPPER_RE.test(nextChar);
      out += isUpperContext ? 'É' : 'é';
    }
    return out;
  });
}

/**
 * Repair classic UTF-8-as-Windows-1252 mojibake (e.g. "ChÃ¢teau" -> "Château",
 * "MillÃ©sime" -> "Millésime", "Â°" -> "°", "â€™" -> "’"), lost-accent U+FFFD
 * replacement sequences, and previously corrupted inline U+2019 quotes ("B’n’dicte" -> "Bénédicte").
 */
export function repairMojibakeText(input: string): string {
  if (!input) return input;
  let text = input;

  // Step 1: Detect double-encoded UTF-8 sequences read as Latin-1/Windows-1252
  if (/[\u00C3\u00C2\u00E2]/.test(text) && /(?:Ã[\u0080-\u00BF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]|Â[°€\u00A0«»]|â€[™“”–—¦])/.test(text)) {
    try {
      // Map Latin-1/cp1252 characters back to original bytes
      const cp1252Map: Record<number, number> = {
        0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85,
        0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a,
        0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92,
        0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97,
        0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c,
        0x017e: 0x9e, 0x0178: 0x9f,
      };
      const bytes = new Uint8Array(text.length);
      let convertible = true;
      for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (code <= 0xff) {
          bytes[i] = code;
        } else if (cp1252Map[code] !== undefined) {
          bytes[i] = cp1252Map[code];
        } else {
          convertible = false;
          break;
        }
      }
      if (convertible) {
        const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        text = decoded;
      }
    } catch {
      // Fallback: targeted common replacements below
    }
  }

  // Step 2: Targeted safe replacements for residual mojibake pairs
  const pairFixes: Array<[string, string]> = [
    ['Ã©', 'é'], ['Ã¨', 'è'], ['Ãª', 'ê'], ['Ã«', 'ë'],
    ['Ã ', 'à'], ['Ã¢', 'â'], ['Ã¤', 'ä'],
    ['Ã§', 'ç'],
    ['Ã®', 'î'], ['Ã¯', 'ï'],
    ['Ã´', 'ô'], ['Ã¶', 'ö'],
    ['Ã¹', 'ù'], ['Ã»', 'û'], ['Ã¼', 'ü'],
    ['Ã‰', 'É'], ['Ãˆ', 'È'], ['ÃŠ', 'Ê'],
    ['Ã€', 'À'], ['Ã‚', 'Â'], ['Ã‡', 'Ç'], ['Ã”', 'Ô'],
    ['Å“', 'œ'], ['Å’', 'Œ'],
    ['Â°', '°'], ['Â«', '«'], ['Â»', '»'], ['Â\u00A0', ' '],
    ['â€™', '’'], ['â€˜', '‘'], ['â€œ', '“'], ['â€\u009d', '”'],
    ['â€“', '–'], ['â€”', '—'], ['â‚¬', '€'], ['â€¦', '…'],
  ];
  for (const [bad, good] of pairFixes) {
    if (text.includes(bad)) text = text.split(bad).join(good);
  }

  // Step 3: Repair common French wine words & names containing U+FFFD or previously corrupted U+2019 (’)
  if (text.includes('\uFFFD') || text.includes('’')) {
    for (const [pattern, replacement] of FRENCH_WINE_REPLACEMENT_FIXES) {
      text =
        typeof replacement === 'function'
          ? text.replace(pattern, replacement)
          : text.replace(pattern, replacement);
    }
    text = repairInlineCorruptedAccent(text);
    if (text.includes('\uFFFD')) {
      text = text.replace(/\uFFFD(?=[\s,;:.!?)]|$)/g, 'é');
    }
  }

  return text;
}

/**
 * Walk a CellarData object and repair any mojibake or replacement-char strings
 * that were stored before proper encoding detection was enabled.
 */
export function repairCellarEncoding(cellar: CellarData): { data: CellarData; fixedCount: number } {
  let fixedCount = 0;
  const fix = (val: string): string => {
    if (!val) return val;
    const repaired = repairMojibakeText(val);
    if (repaired !== val) fixedCount++;
    return repaired;
  };

  const wines = cellar.wines.map((w) => ({
    ...w,
    nom: fix(w.nom),
    producteur: fix(w.producteur),
    pays: fix(w.pays),
    region: fix(w.region),
    appellation: fix(w.appellation),
    cepages: fix(w.cepages),
    formatBouteille: fix(w.formatBouteille),
    classement: fix(w.classement),
    cuvee: fix(w.cuvee),
    reference: fix(w.reference),
    tags: fix(w.tags),
    apogee: fix(w.apogee),
    tempService: fix(w.tempService),
    commentaires: fix(w.commentaires),
  }));

  const producers = cellar.producers.map((p) => ({
    ...p,
    nom: fix(p.nom),
    contactPrincipal: fix(p.contactPrincipal),
    adresse: fix(p.adresse),
    complement: fix(p.complement),
    ville: fix(p.ville),
    pays: fix(p.pays),
    commentaires: fix(p.commentaires),
  }));

  const zones = cellar.zones.map((z) => ({
    ...z,
    nom: fix(z.nom),
    description: z.description ? fix(z.description) : z.description,
  }));

  const slots = cellar.slots.map((s) => ({
    ...s,
    zoneName: fix(s.zoneName),
    nomDuVin: fix(s.nomDuVin),
  }));

  const unplaced = cellar.unplaced.map((u) => ({
    ...u,
    nomDuVin: fix(u.nomDuVin),
  }));

  const consumed = cellar.consumed.map((c) => ({
    ...c,
    nomDuVin: fix(c.nomDuVin),
    producteur: fix(c.producteur),
    appellation: fix(c.appellation),
    region: fix(c.region),
    emplacement: c.emplacement ? fix(c.emplacement) : c.emplacement,
  }));

  if (fixedCount === 0) return { data: cellar, fixedCount: 0 };
  return {
    data: { ...cellar, wines, producers, zones, slots, unplaced, consumed },
    fixedCount,
  };
}

/**
 * Strip UTF-8 BOM, repair mojibake, and normalize line endings.
 */
function normalizeText(raw: string): string {
  return repairMojibakeText(raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n'));
}

/**
 * Auto-detect CSV separator (',', ';', or '\t') by counting occurrences outside quotes on the first non-empty lines.
 */
export function detectCsvSeparator(raw: string): ',' | ';' | '\t' {
  const text = normalizeText(raw);
  const sampleLines = text.split('\n').filter((l) => l.trim().length > 0).slice(0, 5);
  let commas = 0;
  let semis = 0;
  let tabs = 0;
  for (const line of sampleLines) {
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (!inQuotes) {
        if (ch === ',') commas++;
        if (ch === ';') semis++;
        if (ch === '\t') tabs++;
      }
    }
  }
  if (tabs > semis && tabs > commas) return '\t';
  return semis >= commas ? ';' : ',';
}

/**
 * Parse RFC-4180 CSV text into rows of string arrays.
 */
export function parseCsvRows(raw: string, separator?: ',' | ';' | '\t'): string[][] {
  const text = normalizeText(raw);
  if (!text.trim()) return [];
  const sep = separator ?? detectCsvSeparator(text);

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === sep) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  // Last field/row
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) {
      rows.push(row);
    }
  }

  return rows;
}

/**
 * Parse CSV text into an array of header-keyed record objects.
 */
export function parseCsvRecords(raw: string): { headers: string[]; records: Record<string, string>[] } {
  const rows = parseCsvRows(raw);
  if (rows.length === 0) return { headers: [], records: [] };
  const headers = rows[0].map((h) => h.trim());
  const records: Record<string, string>[] = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    const rec: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      rec[headers[c]] = (cells[c] ?? '').trim();
    }
    records.push(rec);
  }
  return { headers, records };
}

/**
 * Normalize a column header for accent-insensitive, punctuation-insensitive,
 * mojibake-resilient matching.
 */
function normKey(s: string): string {
  return repairMojibakeText(s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\uFFFD°'"’`()[\]]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function getField(rec: Record<string, string>, candidates: string[]): string {
  const entries = Object.entries(rec);
  for (const cand of candidates) {
    const target = normKey(cand);
    const hit = entries.find(([k]) => normKey(k) === target);
    if (hit && hit[1] !== undefined && hit[1] !== '') return hit[1];
  }
  // Fallback: loose prefix/compact match (handles e.g. "Millsime", "Cpages", "Rgion", "Degr d'alcool")
  for (const cand of candidates) {
    const targetCompact = normKey(cand).replace(/[^a-z0-9]/g, '');
    if (targetCompact.length < 3) continue;
    const hit = entries.find(([k]) => {
      const kc = normKey(k).replace(/[^a-z0-9]/g, '');
      return kc === targetCompact || (kc.length >= 4 && kc.startsWith(targetCompact.slice(0, 6)));
    });
    if (hit && hit[1] !== undefined && hit[1] !== '') return hit[1];
  }
  return '';
}

/**
 * Parse French numeric strings like "13,5", "45,00 €", "12.5%", "17/20" (first number).
 */
export function parseFrenchNumber(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  // Remove currency symbols, spaces, non-breaking spaces, degree/percent signs
  const cleaned = trimmed
    .replace(/[\s\u00A0\u202F€$£%°]/g, '')
    .replace(/\/(20|100|5)$/, '')
    .replace(',', '.');
  const match = cleaned.match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const n = Number(match[0]);
  return Number.isFinite(n) ? n : null;
}

export function parseInteger(value: string | number | null | undefined, fallback = 0): number {
  const n = parseFrenchNumber(value);
  return n === null ? fallback : Math.round(n);
}

export function normalizeWineColor(raw: string): WineColor {
  const n = normKey(raw);
  if (n.includes('blanc')) return 'Blanc';
  if (n.includes('rose')) return 'Rosé';
  if (n.includes('effervescent') || n.includes('champagne') || n.includes('cremant') || n.includes('petillant') || n.includes('bulle')) {
    return 'Effervescent';
  }
  if (n.includes('liquoreux') || n.includes('moelleux') || n.includes('doux') || n.includes('sauternes') || n.includes('vdn')) {
    return 'Liquoreux';
  }
  return 'Rouge';
}

export function parseVintage(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/\b(19\d{2}|20\d{2})\b/);
  if (match) return Number(match[1]);
  return null;
}

/**
 * Determine maturity status from Apogée text relative to referenceYear (defaults to current year).
 */
export function getMaturityStatus(apogee: string, referenceYear = new Date().getFullYear()): MaturityStatus {
  const raw = (apogee ?? '').trim();
  if (!raw) return 'unknown';
  const low = normKey(raw);

  if (low.includes('a boire') || low.includes('boire maintenant') || low.includes('urgent')) {
    return 'to_drink';
  }

  // Range e.g. "2024 - 2030" or "2024-2030" or "2024 / 2030"
  const years = [...raw.matchAll(/\b(19\d{2}|20\d{2})\b/g)].map((m) => Number(m[1]));

  if (years.length >= 2) {
    const start = Math.min(years[0], years[1]);
    const end = Math.max(years[0], years[1]);
    if (referenceYear > end) return 'past';
    if (referenceYear === end) return 'to_drink';
    if (referenceYear >= start && referenceYear < end) return 'peak';
    if (referenceYear < start) return 'wait';
  }

  if (years.length === 1) {
    const y = years[0];
    if (low.includes('+') || low.includes('a partir') || low.includes('des')) {
      return referenceYear >= y ? 'peak' : 'wait';
    }
    if (low.includes('jusqu') || low.includes('avant')) {
      if (referenceYear > y) return 'past';
      if (referenceYear === y || referenceYear === y - 1) return 'to_drink';
      return 'peak';
    }
    if (referenceYear > y + 1) return 'past';
    if (referenceYear === y || referenceYear === y + 1) return 'to_drink';
    if (referenceYear === y - 1) return 'peak';
    return 'wait';
  }

  if (low.includes('apogee') || low.includes('a point') || low.includes('pret')) return 'peak';
  if (low.includes('garde') || low.includes('attendre') || low.includes('jeune')) return 'wait';
  if (low.includes('passe') || low.includes('declin')) return 'past';

  return 'unknown';
}

export const MATURITY_LABELS: Record<MaturityStatus, string> = {
  to_drink: 'À boire',
  peak: 'À point / Apogée',
  wait: 'À garder',
  past: 'Passé son apogée',
  unknown: 'Non renseigné',
};

export type PlocFileKind = 'vins' | 'caves' | 'producteurs' | 'unknown';

/**
 * Identify whether a CSV file is PLOC Vins, Caves, or Producteurs based on headers and filename.
 */
export function detectPlocFileKind(fileName: string, headers: string[]): PlocFileKind {
  const normHeaders = headers.map(normKey);
  const name = normKey(fileName);

  const hasLigne = normHeaders.some((h) => h === 'ligne');
  const hasColonne = normHeaders.some((h) => h === 'colonne');
  const hasIdContact = normHeaders.some((h) => h === 'idcontact');
  const hasCouleur = normHeaders.some((h) => h === 'couleur');
  const hasIdVin = normHeaders.some((h) => h === 'idvin');
  const hasContactPrincipal = normHeaders.some((h) => h.includes('contact principal'));
  const hasCodePostal = normHeaders.some((h) => h.includes('code postal'));

  if (hasLigne && hasColonne) return 'caves';
  if (hasContactPrincipal || (hasIdContact && hasCodePostal && !hasIdVin)) return 'producteurs';
  if (hasCouleur || (hasIdVin && !hasLigne)) return 'vins';

  if (name.includes('cave')) return 'caves';
  if (name.includes('producteur') || name.includes('contact')) return 'producteurs';
  if (name.includes('vin')) return 'vins';
  return 'unknown';
}

export function parseProducersCsv(raw: string): Producer[] {
  const { records } = parseCsvRecords(raw);
  return records
    .map((rec, idx) => {
      const idContact = getField(rec, ['IdContact']) || `prod-import-${idx + 1}`;
      const nom = getField(rec, ['Nom']);
      if (!nom && !idContact) return null;
      return {
        idContact,
        nom,
        contactPrincipal: getField(rec, ['Contact principal']),
        adresse: getField(rec, ['Adresse']),
        complement: getField(rec, ['Complément', 'Complement']),
        codePostal: getField(rec, ['Code postal']),
        ville: getField(rec, ['Ville']),
        pays: getField(rec, ['Pays']),
        email: getField(rec, ['Email']),
        siteWeb: getField(rec, ['Site web']),
        telephone: getField(rec, ['Téléphone', 'Telephone']),
        portable: getField(rec, ['Portable']),
        fax: getField(rec, ['Fax']),
        commentaires: getField(rec, ['Commentaires']),
      };
    })
    .filter((p): p is Producer => p !== null);
}

export function parseWinesCsv(raw: string): Wine[] {
  const { records } = parseCsvRecords(raw);
  return records
    .map((rec, idx) => {
      const nom = getField(rec, ['Nom du vin', 'Nom']);
      const idVin = getField(rec, ['IdVin']) || `vin-import-${idx + 1}`;
      if (!nom && !getField(rec, ['IdVin'])) return null;
      const stock = Math.max(0, parseInteger(getField(rec, ['Stock']), 0));
      const stockEnCaveRaw = getField(rec, ['Stock (en cave)', 'Stock en cave']);
      const stockEnCave = stockEnCaveRaw === '' ? 0 : Math.max(0, parseInteger(stockEnCaveRaw, 0));
      return {
        idVin: idVin.trim(),
        idContact: getField(rec, ['IdContact', 'Id Contact', 'IdProducteur']).trim(),
        nom: nom || 'Vin sans nom',
        millesime: parseVintage(getField(rec, ['Millésime', 'Millesime', 'Millsime', 'Annee', 'Année', 'Vintage'])),
        couleur: normalizeWineColor(getField(rec, ['Couleur', 'Type', 'Robe'])),
        stock,
        stockEnCave,
        producteur: getField(rec, ['Producteur', 'Domaine', 'Château', 'Chateau', 'Vigneron']),
        pays: getField(rec, ['Pays', 'Country']),
        region: getField(rec, ['Région', 'Region', 'Rgion']),
        appellation: getField(rec, ['Appellation', 'AOC', 'AOP', 'IGP']),
        cepages: getField(rec, ['Cépages', 'Cepages', 'Cpages', 'Cépage', 'Cepage']),
        formatBouteille: getField(rec, ['Format de bouteille', 'Format', 'Contenance']) || '75 cl',
        classement: getField(rec, ['Classement', 'Cru']),
        cuvee: getField(rec, ['Cuvée', 'Cuvee', 'Cuve']),
        degreAlcool: parseFrenchNumber(getField(rec, ["Degré d'alcool", "Degre d'alcool", 'Degré', 'Alcool', 'Degre'])),
        reference: getField(rec, ['Référence', 'Reference', 'Rfrence', 'Ref']),
        tags: getField(rec, ['Tags', 'Etiquettes', 'Mots-clés']),
        apogee: getField(rec, ['Apogée', 'Apogee', 'Apoge', 'Garde', 'Maturité']),
        tempService: getField(rec, ['T° de service', 'T de service', 'Temperature de service', 'Température de service', 'Service']),
        estimation: parseFrenchNumber(getField(rec, ['Estimation', 'Prix', 'Valeur', 'Cote'])),
        note: parseFrenchNumber(getField(rec, ['Note', 'Score'])),
        commentaires: getField(rec, ['Commentaires', 'Commentaire', 'Notes', 'Notes de dégustation']),
        idDocument: getField(rec, ['IdDocument']),
        idDocumentCouverture: getField(rec, ['IdDocumentCouverture']),
      } satisfies Wine;
    })
    .filter((w): w is Wine => w !== null);
}

export interface ParsedCavesResult {
  zones: CellarZone[];
  slots: CellarSlot[];
}

export function parseCavesCsv(raw: string): ParsedCavesResult {
  const { records } = parseCsvRecords(raw);
  const zoneDims = new Map<string, { maxL: number; maxC: number }>();
  const slots: CellarSlot[] = [];

  for (const rec of records) {
    const zoneName = getField(rec, ['Nom']) || 'Casier principal';
    const ligne = Math.max(1, parseInteger(getField(rec, ['Ligne']), 1));
    const colonne = Math.max(1, parseInteger(getField(rec, ['Colonne']), 1));

    const prev = zoneDims.get(zoneName) ?? { maxL: 0, maxC: 0 };
    zoneDims.set(zoneName, {
      maxL: Math.max(prev.maxL, ligne),
      maxC: Math.max(prev.maxC, colonne),
    });

    const idVin = getField(rec, ['IdVin', 'Id Vin']).trim();
    if (idVin) {
      slots.push({
        zoneName,
        ligne,
        colonne,
        idVin,
        nomDuVin: getField(rec, ['Nom du vin', 'Nom']),
        millesime: parseVintage(getField(rec, ['Millésime', 'Millesime', 'Millsime', 'Annee'])),
      });
    }
  }

  const zones: CellarZone[] = Array.from(zoneDims.entries()).map(([nom, dims], i) => ({
    id: `zone-${normKey(nom).replace(/[^a-z0-9]+/g, '-') || i + 1}`,
    nom,
    lignes: Math.max(1, dims.maxL),
    colonnes: Math.max(1, dims.maxC),
  }));

  return { zones, slots };
}

/**
 * Rebuild unplaced bottles list so that for every wine,
 * placed slots + unplaced entries matches wine.stock (or when stock > stockEnCave).
 */
export function buildUnplacedBottles(wines: Wine[], slots: CellarSlot[]): UnplacedBottle[] {
  const placedCountByVin = new Map<string, number>();
  for (const slot of slots) {
    placedCountByVin.set(slot.idVin, (placedCountByVin.get(slot.idVin) ?? 0) + 1);
  }

  const unplaced: UnplacedBottle[] = [];
  for (const wine of wines) {
    const placed = placedCountByVin.get(wine.idVin) ?? 0;
    const expectedTotal = Math.max(wine.stock, wine.stockEnCave);
    const missing = Math.max(0, expectedTotal - placed);
    for (let i = 0; i < missing; i++) {
      unplaced.push({
        id: `unplaced-${wine.idVin}-${i + 1}`,
        idVin: wine.idVin,
        nomDuVin: wine.nom,
        millesime: wine.millesime,
      });
    }
  }
  return unplaced;
}

function hasCorruptedChars(value: string): boolean {
  if (!value) return false;
  if (/[\uFFFD]/.test(value)) return true;
  if (/(?:Ã[\u0080-\u00BF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]|Â[°€\u00A0«»]|â€[™“”–—¦])/.test(value)) {
    return true;
  }
  return repairMojibakeText(value) !== value;
}

function normWineMatchName(value: string): string {
  return repairMojibakeText(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normFormatBucket(value: string): string {
  const n = normWineMatchName(value);
  if (n.includes('magnum') || n.includes('150')) return 'magnum';
  if (n.includes('jeroboam') || n.includes('300')) return 'jeroboam';
  if (n.includes('demi') || n.includes('375') || n.includes('37 5')) return 'demi';
  return 'bouteille';
}

function findMatchingCsvWine(existing: Wine, csvWines: Wine[], byExactId: Map<string, Wine>): Wine | undefined {
  const cleanId = existing.idVin.trim().toLowerCase();
  if (cleanId) {
    const exact = byExactId.get(cleanId);
    if (exact) return exact;

    if (cleanId.length >= 8) {
      const prefixMatches = csvWines.filter((cw) => {
        const cid = cw.idVin.trim().toLowerCase();
        return cid.length >= 8 && (cid.startsWith(cleanId) || cleanId.startsWith(cid));
      });
      if (prefixMatches.length === 1) return prefixMatches[0];
    }
  }

  const targetName = normWineMatchName(existing.nom);
  if (!targetName) return undefined;

  // Never cross-match two wines that both specify conflicting vintages
  const nameMatches = csvWines.filter((cw) => {
    if (normWineMatchName(cw.nom) !== targetName) return false;
    if (existing.millesime !== null && cw.millesime !== null && existing.millesime !== cw.millesime) {
      return false;
    }
    return true;
  });
  if (nameMatches.length === 0) return undefined;

  const targetFormat = normFormatBucket(existing.formatBouteille);
  const targetApp = normWineMatchName(existing.appellation);

  // If both have the exact same vintage, disambiguate by color and format
  if (existing.millesime !== null) {
    const exactVintage = nameMatches.filter((cw) => cw.millesime === existing.millesime);
    if (exactVintage.length === 1) return exactVintage[0];
    const byColorFormat = exactVintage.filter(
      (cw) => cw.couleur === existing.couleur && normFormatBucket(cw.formatBouteille) === targetFormat
    );
    if (byColorFormat.length === 1) return byColorFormat[0];
    const byColor = exactVintage.filter((cw) => cw.couleur === existing.couleur);
    if (byColor.length === 1) return byColor[0];
  }

  if (targetApp) {
    const byColorApp = nameMatches.filter(
      (cw) => cw.couleur === existing.couleur && normWineMatchName(cw.appellation) === targetApp
    );
    if (byColorApp.length === 1) return byColorApp[0];
  }

  const byColorFormat = nameMatches.filter(
    (cw) => cw.couleur === existing.couleur && normFormatBucket(cw.formatBouteille) === targetFormat
  );
  if (byColorFormat.length === 1) return byColorFormat[0];

  const byColor = nameMatches.filter((cw) => cw.couleur === existing.couleur);
  if (byColor.length === 1) return byColor[0];

  if (nameMatches.length === 1) return nameMatches[0];
  return undefined;
}

function mergeWineMissingFields(
  existing: Wine,
  source: Wine,
  linkedProd?: Producer
): { wine: Wine; filledCount: number; vintageFilled: boolean } {
  let filledCount = 0;
  let vintageFilled = false;

  const pickStr = (
    currentVal: string,
    sourceVal: string,
    allowCleanReplace = false
  ): string => {
    const src = (sourceVal ?? '').trim();
    if (!src) return currentVal;
    const cur = (currentVal ?? '').trim();
    if (!cur || cur === 'Vin sans nom') {
      filledCount++;
      return src;
    }
    if (allowCleanReplace && hasCorruptedChars(cur) && !hasCorruptedChars(src)) {
      filledCount++;
      return src;
    }
    return currentVal;
  };

  const nextMillesime =
    existing.millesime !== null ? existing.millesime : source.millesime;
  if (existing.millesime === null && source.millesime !== null) {
    filledCount++;
    vintageFilled = true;
  }

  const curFormat = (existing.formatBouteille ?? '').trim();
  const srcFormat = (source.formatBouteille ?? '').trim();
  const nextFormat =
    !curFormat || (curFormat === '75 cl' && srcFormat && srcFormat !== 'Bouteille' && srcFormat !== '75 cl')
      ? (srcFormat || curFormat || '75 cl')
      : curFormat;
  if (nextFormat !== existing.formatBouteille && srcFormat) filledCount++;

  // If the wine was a stub created without appellation/region and defaulted to Rouge, accept CSV color
  const shouldAdoptColor =
    existing.couleur === 'Rouge' &&
    source.couleur !== 'Rouge' &&
    !existing.appellation.trim() &&
    !existing.region.trim();
  const nextCouleur = shouldAdoptColor ? source.couleur : existing.couleur;
  if (shouldAdoptColor) filledCount++;

  const pickNum = (currentVal: number | null, sourceVal: number | null): number | null => {
    if (currentVal !== null && currentVal !== undefined) return currentVal;
    if (sourceVal !== null && sourceVal !== undefined) {
      filledCount++;
      return sourceVal;
    }
    return currentVal;
  };

  const nextName =
    hasCorruptedChars(existing.nom) && !hasCorruptedChars(source.nom)
      ? (() => {
          filledCount++;
          return source.nom;
        })()
      : existing.nom === 'Vin sans nom' && source.nom
        ? (() => {
            filledCount++;
            return source.nom;
          })()
        : existing.nom;

  const wine: Wine = {
    ...existing,
    nom: nextName,
    idContact: pickStr(existing.idContact, source.idContact),
    millesime: nextMillesime,
    couleur: nextCouleur,
    producteur: pickStr(existing.producteur, source.producteur || linkedProd?.nom || '', true),
    pays: pickStr(existing.pays, source.pays || linkedProd?.pays || '', true),
    region: pickStr(existing.region, source.region, true),
    appellation: pickStr(existing.appellation, source.appellation, true),
    cepages: pickStr(existing.cepages, source.cepages, true),
    formatBouteille: nextFormat,
    classement: pickStr(existing.classement, source.classement, true),
    cuvee: pickStr(existing.cuvee, source.cuvee, true),
    degreAlcool: pickNum(existing.degreAlcool, source.degreAlcool),
    reference: pickStr(existing.reference, source.reference),
    tags: pickStr(existing.tags, source.tags, true),
    apogee: pickStr(existing.apogee, source.apogee, true),
    tempService: pickStr(existing.tempService, source.tempService, true),
    estimation: pickNum(existing.estimation, source.estimation),
    note: pickNum(existing.note, source.note),
    commentaires: pickStr(existing.commentaires, source.commentaires, true),
    idDocument: pickStr(existing.idDocument, source.idDocument),
    idDocumentCouverture: pickStr(existing.idDocumentCouverture, source.idDocumentCouverture),
  };

  return { wine, filledCount, vintageFilled };
}

export interface BackfillOptions {
  /**
   * When true, copies the CSV "Estimation" column (when > 0) into `prixAchat`
   * for any matched wine whose `prixAchat` is currently empty (null/undefined).
   * Never overwrites an existing user-entered `prixAchat`.
   */
  mapEstimationToPurchasePrice?: boolean;
  /**
   * When true (typically paired with `mapEstimationToPurchasePrice`), leaves all
   * other wine fields—including current `estimation`—untouched and only populates
   * missing `prixAchat` values.
   */
  onlyPurchasePrice?: boolean;
}

export interface BackfillResult {
  data: CellarData;
  winesMatched: number;
  winesUpdated: number;
  fieldsFilled: number;
  vintagesFilled: number;
  slotsUpdated: number;
  purchasePricesFilled: number;
}

/**
 * Fill missing metadata (millésime, producteur, appellation, cépages, degré, apogée,
 * T° de service, estimation, format, etc.) and repair corrupted text on existing cellar
 * wines using a reference PLOC Vins CSV export — without overwriting photos, AI notes,
 * stock counts, or rack placements. Optionally maps the CSV "Estimation" column to
 * `prixAchat` (purchase price) without altering current market `estimation`.
 */
export function backfillCellarFromVinsCsv(
  cellar: CellarData,
  vinsCsv: string,
  options: BackfillOptions = {}
): BackfillResult {
  const { mapEstimationToPurchasePrice = false, onlyPurchasePrice = false } = options;
  const csvWines = parseWinesCsv(vinsCsv);
  if (csvWines.length === 0 || cellar.wines.length === 0) {
    return {
      data: cellar,
      winesMatched: 0,
      winesUpdated: 0,
      fieldsFilled: 0,
      vintagesFilled: 0,
      slotsUpdated: 0,
      purchasePricesFilled: 0,
    };
  }

  const byExactId = new Map<string, Wine>();
  for (const cw of csvWines) {
    const k = cw.idVin.trim().toLowerCase();
    if (k) byExactId.set(k, cw);
  }

  let winesMatched = 0;
  let winesUpdated = 0;
  let fieldsFilled = 0;
  let vintagesFilled = 0;
  let purchasePricesFilled = 0;

  const wines = cellar.wines.map((existing) => {
    const match = findMatchingCsvWine(existing, csvWines, byExactId);
    if (!match) return existing;
    winesMatched++;

    let nextWine = existing;
    let wineFilledCount = 0;

    if (!onlyPurchasePrice) {
      const res = mergeWineMissingFields(existing, match);
      nextWine = res.wine;
      wineFilledCount += res.filledCount;
      if (res.vintageFilled) vintagesFilled++;

      // When the CSV Estimation column represents purchase price, don't copy it into current estimation
      if (mapEstimationToPurchasePrice && existing.estimation === null && match.estimation !== null) {
        nextWine = { ...nextWine, estimation: existing.estimation };
        wineFilledCount = Math.max(0, wineFilledCount - 1);
      }
    }

    if (
      mapEstimationToPurchasePrice &&
      (nextWine.prixAchat === null || nextWine.prixAchat === undefined) &&
      match.estimation !== null &&
      match.estimation > 0
    ) {
      nextWine = { ...nextWine, prixAchat: match.estimation };
      wineFilledCount++;
      purchasePricesFilled++;
    }

    if (wineFilledCount > 0) {
      winesUpdated++;
      fieldsFilled += wineFilledCount;
    }
    return nextWine;
  });

  if (winesUpdated === 0) {
    return {
      data: cellar,
      winesMatched,
      winesUpdated: 0,
      fieldsFilled: 0,
      vintagesFilled: 0,
      slotsUpdated: 0,
      purchasePricesFilled: 0,
    };
  }

  if (onlyPurchasePrice) {
    return {
      data: {
        ...cellar,
        updatedAt: new Date().toISOString(),
        wines,
      },
      winesMatched,
      winesUpdated,
      fieldsFilled,
      vintagesFilled: 0,
      slotsUpdated: 0,
      purchasePricesFilled,
    };
  }

  const winesById = new Map(wines.map((w) => [w.idVin, w]));
  let slotsUpdated = 0;

  const slots = cellar.slots.map((s) => {
    const w = winesById.get(s.idVin);
    if (!w) return s;
    const nextMil = s.millesime ?? w.millesime;
    const nextName = w.nom || s.nomDuVin;
    if (nextMil !== s.millesime || nextName !== s.nomDuVin) {
      slotsUpdated++;
      return { ...s, millesime: nextMil, nomDuVin: nextName };
    }
    return s;
  });

  const unplaced = cellar.unplaced.map((u) => {
    const w = winesById.get(u.idVin);
    if (!w) return u;
    const nextMil = u.millesime ?? w.millesime;
    const nextName = w.nom || u.nomDuVin;
    if (nextMil !== u.millesime || nextName !== u.nomDuVin) {
      return { ...u, millesime: nextMil, nomDuVin: nextName };
    }
    return u;
  });

  return {
    data: {
      ...cellar,
      updatedAt: new Date().toISOString(),
      wines,
      slots,
      unplaced,
    },
    winesMatched,
    winesUpdated,
    fieldsFilled,
    vintagesFilled,
    slotsUpdated,
    purchasePricesFilled,
  };
}

export interface PlocImportInput {
  vinsCsv?: string;
  cavesCsv?: string;
  producteursCsv?: string;
  mode: ImportMode;
}

export function importPlocFiles(
  current: CellarData,
  input: PlocImportInput
): { data: CellarData; summary: ImportSummary } {
  const warnings: string[] = [];

  const parsedProducers = input.producteursCsv ? parseProducersCsv(input.producteursCsv) : [];
  const parsedWines = input.vinsCsv ? parseWinesCsv(input.vinsCsv) : [];
  const parsedCaves = input.cavesCsv ? parseCavesCsv(input.cavesCsv) : null;

  // Merge/Replace Producers
  const producerMap = new Map<string, Producer>();
  if (input.mode === 'merge') {
    for (const p of current.producers) producerMap.set(p.idContact, p);
  } else if (!input.producteursCsv) {
    // Replace only producers if producers file provided; otherwise keep empty
    producerMap.clear();
  }
  for (const p of parsedProducers) producerMap.set(p.idContact, p);
  const producers = Array.from(producerMap.values());

  // Merge/Replace Wines
  const wineMap = new Map<string, Wine>();
  if (input.mode === 'merge') {
    for (const w of current.wines) wineMap.set(w.idVin, w);
  }
  for (const w of parsedWines) {
    // Auto-fill producer name from Producteurs.csv via IdContact if empty
    const linkedProd = w.idContact ? producerMap.get(w.idContact) : undefined;
    const existing = input.mode === 'merge' ? wineMap.get(w.idVin) : undefined;
    if (existing) {
      // Preserve photos, AI enrichment, and existing user values while filling missing fields
      // (including millésime, appellation, cépages, accents) and updating stock counts from CSV
      const merged = mergeWineMissingFields(existing, w, linkedProd).wine;
      wineMap.set(w.idVin, {
        ...merged,
        stock: w.stock > 0 ? w.stock : existing.stock,
        stockEnCave: w.stockEnCave > 0 ? w.stockEnCave : existing.stockEnCave,
      });
    } else {
      const enriched: Wine = {
        ...w,
        producteur: w.producteur || linkedProd?.nom || '',
        pays: w.pays || linkedProd?.pays || '',
      };
      wineMap.set(w.idVin, enriched);
    }
  }

  // If merging and only Producteurs.csv was uploaded, enrich existing wines' producer name if missing
  if (input.mode === 'merge' && parsedProducers.length > 0 && parsedWines.length === 0) {
    for (const [idVin, w] of wineMap.entries()) {
      if (w.idContact && !w.producteur) {
        const linked = producerMap.get(w.idContact);
        if (linked?.nom) {
          wineMap.set(idVin, { ...w, producteur: linked.nom });
        }
      }
    }
  }

  // Merge/Replace Zones & Slots
  let zones: CellarZone[];
  let slots: CellarSlot[];

  if (parsedCaves) {
    if (input.mode === 'replace') {
      zones = parsedCaves.zones;
      slots = parsedCaves.slots;
    } else {
      const zoneMap = new Map<string, CellarZone>();
      for (const z of current.zones) zoneMap.set(normKey(z.nom), { ...z });
      for (const z of parsedCaves.zones) {
        const key = normKey(z.nom);
        const existing = zoneMap.get(key);
        if (existing) {
          zoneMap.set(key, {
            ...existing,
            lignes: Math.max(existing.lignes, z.lignes),
            colonnes: Math.max(existing.colonnes, z.colonnes),
          });
        } else {
          zoneMap.set(key, z);
        }
      }
      zones = Array.from(zoneMap.values());

      // Merge slots keyed by zone+ligne+colonne
      const slotMap = new Map<string, CellarSlot>();
      for (const s of current.slots) {
        slotMap.set(`${normKey(s.zoneName)}:${s.ligne}:${s.colonne}`, s);
      }
      for (const s of parsedCaves.slots) {
        slotMap.set(`${normKey(s.zoneName)}:${s.ligne}:${s.colonne}`, s);
      }
      slots = Array.from(slotMap.values());
    }
  } else {
    zones = input.mode === 'replace' && input.vinsCsv ? [...current.zones] : [...current.zones];
    slots = input.mode === 'replace' && input.vinsCsv ? [] : [...current.slots];
    if (input.mode === 'replace' && input.vinsCsv && zones.length === 0) {
      zones = [{ id: 'zone-casier-principal', nom: 'Casier principal', lignes: 6, colonnes: 6 }];
    }
  }

  // Link slot labels to wine records & auto-create stub Wine records for orphan Caves.csv entries
  let placedCount = 0;
  const finalSlots: CellarSlot[] = [];
  for (const s of slots) {
    const cleanId = s.idVin.trim();
    let wine = wineMap.get(cleanId);
    if (!wine) {
      if (s.nomDuVin) {
        const stub: Wine = {
          idVin: cleanId,
          idContact: '',
          nom: s.nomDuVin,
          millesime: s.millesime,
          couleur: normalizeWineColor(s.nomDuVin),
          stock: 1,
          stockEnCave: 1,
          producteur: '',
          pays: 'France',
          region: '',
          appellation: '',
          cepages: '',
          formatBouteille: '75 cl',
          classement: '',
          cuvee: '',
          degreAlcool: null,
          reference: '',
          tags: '',
          apogee: '',
          tempService: '',
          estimation: null,
          note: null,
          commentaires: '',
          idDocument: '',
          idDocumentCouverture: '',
        };
        wineMap.set(cleanId, stub);
        wine = stub;
        warnings.push(
          `Fiche créée automatiquement pour « ${s.nomDuVin} » (${s.zoneName} L${s.ligne}C${s.colonne}) — complétable avec l’IA.`
        );
      } else {
        warnings.push(
          `Emplacement ${s.zoneName} L${s.ligne}C${s.colonne} référence IdVin "${cleanId}" absent de la liste des vins.`
        );
        continue;
      }
    }
    finalSlots.push({
      ...s,
      idVin: cleanId,
      nomDuVin: wine.nom,
      millesime: wine.millesime ?? s.millesime,
    });
    placedCount++;
  }

  // Reconcile stockEnCave with actually placed bottles from Caves.csv when Caves.csv was supplied
  const placedByVin = new Map<string, number>();
  for (const s of finalSlots) {
    placedByVin.set(s.idVin, (placedByVin.get(s.idVin) ?? 0) + 1);
  }

  const wines = Array.from(wineMap.values()).map((w) => {
    const placed = placedByVin.get(w.idVin) ?? 0;
    if (parsedCaves) {
      return {
        ...w,
        stockEnCave: placed,
        stock: w.stock > 0 ? w.stock : placed,
      };
    }
    return w;
  });

  // Compute unplaced bottles when Stock > Stock (en cave) (i.e. Stock > placed)
  const unplaced = buildUnplacedBottles(wines, finalSlots);

  const zonesCreated = parsedCaves
    ? input.mode === 'replace'
      ? parsedCaves.zones.length
      : parsedCaves.zones.filter((z) => !current.zones.some((cz) => normKey(cz.nom) === normKey(z.nom))).length
    : 0;

  const data: CellarData = {
    version: 1,
    updatedAt: new Date().toISOString(),
    wines,
    producers,
    zones,
    slots: finalSlots,
    unplaced,
    consumed: input.mode === 'replace' ? [] : current.consumed,
  };

  return {
    data,
    summary: {
      mode: input.mode,
      zonesCreated,
      referencesImported: parsedWines.length,
      producersImported: parsedProducers.length,
      bottlesPlaced: placedCount,
      bottlesUnplaced: unplaced.length,
      warnings,
    },
  };
}

/**
 * Format a CSV field safely (RFC 4180) with ';' separator for French Excel/PLOC compatibility.
 */
function csvEscape(value: string | number | null | undefined, sep = ';'): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str.includes(sep) || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatFrenchDecimal(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '';
  return String(n).replace('.', ',');
}

export function exportVinsCsv(data: CellarData): string {
  const headers = [
    'Nom du vin',
    'Millésime',
    'Couleur',
    'Stock',
    'Stock (en cave)',
    'Producteur',
    'Pays',
    'Région',
    'Appellation',
    'Cépages',
    'Format de bouteille',
    'Classement',
    'Cuvée',
    "Degré d'alcool",
    'Référence',
    'Tags',
    'Apogée',
    'T° de service',
    'Estimation',
    'Note',
    'Commentaires',
    'IdVin',
    'IdContact',
    'IdDocument',
    'IdDocumentCouverture',
  ];
  const lines = [headers.join(';')];
  for (const w of data.wines) {
    lines.push(
      [
        w.nom,
        w.millesime,
        w.couleur,
        w.stock,
        w.stockEnCave,
        w.producteur,
        w.pays,
        w.region,
        w.appellation,
        w.cepages,
        w.formatBouteille,
        w.classement,
        w.cuvee,
        formatFrenchDecimal(w.degreAlcool),
        w.reference,
        w.tags,
        w.apogee,
        w.tempService,
        formatFrenchDecimal(w.estimation),
        formatFrenchDecimal(w.note),
        w.commentaires,
        w.idVin,
        w.idContact,
        w.idDocument,
        w.idDocumentCouverture,
      ]
        .map((v) => csvEscape(v))
        .join(';')
    );
  }
  return '\uFEFF' + lines.join('\n');
}

export function exportCavesCsv(data: CellarData): string {
  const headers = ['Nom', 'Ligne', 'Colonne', 'Nom du vin', 'Millésime', 'IdVin'];
  const lines = [headers.join(';')];
  const slotMap = new Map<string, CellarSlot>();
  for (const s of data.slots) {
    slotMap.set(`${s.zoneName}:${s.ligne}:${s.colonne}`, s);
  }
  for (const z of data.zones) {
    for (let l = 1; l <= z.lignes; l++) {
      for (let c = 1; c <= z.colonnes; c++) {
        const slot = slotMap.get(`${z.nom}:${l}:${c}`);
        lines.push(
          [z.nom, l, c, slot?.nomDuVin ?? '', slot?.millesime ?? '', slot?.idVin ?? '']
            .map((v) => csvEscape(v))
            .join(';')
        );
      }
    }
  }
  return '\uFEFF' + lines.join('\n');
}

export function exportProducteursCsv(data: CellarData): string {
  const headers = [
    'Nom',
    'Contact principal',
    'Adresse',
    'Complément',
    'Code postal',
    'Ville',
    'Pays',
    'Email',
    'Site web',
    'Téléphone',
    'Portable',
    'Fax',
    'Commentaires',
    'IdContact',
  ];
  const lines = [headers.join(';')];
  for (const p of data.producers) {
    lines.push(
      [
        p.nom,
        p.contactPrincipal,
        p.adresse,
        p.complement,
        p.codePostal,
        p.ville,
        p.pays,
        p.email,
        p.siteWeb,
        p.telephone,
        p.portable,
        p.fax,
        p.commentaires,
        p.idContact,
      ]
        .map((v) => csvEscape(v))
        .join(';')
    );
  }
  return '\uFEFF' + lines.join('\n');
}
