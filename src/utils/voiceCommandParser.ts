import type { CellarSlot, Wine } from '../types/cellar';

export type VoiceIntent = 'add' | 'remove';

export interface ParsedVoiceCommand {
  action: VoiceIntent;
  rawTranscript: string;
  quantity: number;
  removeAll: boolean;
  vintage: number | null;
  bottleFormat: string;
  zoneHint: string;
  wineQuery: string;
}

const FRENCH_NUMBERS: Record<string, number> = {
  un: 1,
  une: 1,
  deux: 2,
  trois: 3,
  troi: 3,
  quatre: 4,
  quatr: 4,
  katr: 4,
  cinq: 5,
  six: 6,
  cis: 6,
  sept: 7,
  huit: 8,
  uit: 8,
  neuf: 9,
  neufs: 9,
  dix: 10,
  dize: 10,
  onze: 11,
  douze: 12,
  treize: 13,
  quatorze: 14,
  quinze: 15,
  seize: 16,
  dixsept: 17,
  'dix-sept': 17,
  'dix-huit': 18,
  'dix-neuf': 19,
  vingt: 20,
  'vingt-et-un': 21,
  'vingt et un': 21,
  'vingt-deux': 22,
  'vingt-trois': 23,
  'vingt-quatre': 24,
  trente: 30,
  'trente-six': 36,
  quarante: 40,
  'quarante-huit': 48,
  soixante: 60,
};

const GENERIC_WINE_TOKENS = new Set([
  'chateau',
  'domaine',
  'clos',
  'mas',
  'maison',
  'cave',
  'cuvee',
  'cru',
  'grand',
  'vin',
  'de',
  'du',
  'des',
  'la',
  'le',
  'les',
  'au',
  'aux',
  'en',
  'et',
  'd',
  'l',
]);

export function normalizeVoiceMatch(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, ' ')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/[-\s]+/g, ' ')
    .trim();
}

function parseFrenchQuantityToken(token: string): number | null {
  const clean = token.trim().toLowerCase().replace(/\s+/g, ' ');
  if (/^\d+$/.test(clean)) {
    const n = Number(clean);
    return n >= 1 && n <= 99 ? n : null;
  }
  return FRENCH_NUMBERS[clean] ?? null;
}

const REMOVE_VERBS_REGEX =
  /^(?:supprimer|supprimes|supprimez|supprime|supprim[ée]e?s?|enlever|enl[èe]ves|enlevez|enl[èe]ve|enlev[ée]e?s?|retirer|retires|retirez|retire|retir[ée]e?s?|sortir|sors|sortez|sort|sortie?s?|consommer|consommes|consommez|consomme|consomm[ée]e?s?|boire|bois|bue?s?|ouvrir|ouvres|ouvrez|ouvre|ouverte?s?|d[ée]guster|d[ée]gustes|d[ée]gustez|d[ée]guste|d[ée]gust[ée]e?s?|finir|finis|finissez|finie?s?|terminer|termines|terminez|termine|termin[ée]e?s?|vider|vides|videz|vide|vid[ée]e?s?|d[ée]stocker|d[ée]stockes|d[ée]stockez|d[ée]stocke|d[ée]stock[ée]e?s?|effacer|effaces|effacez|efface|effac[ée]e?s?)(?=\s|$|[.,;!?…])\s*/i;

const ADD_VERBS_REGEX =
  /^(?:ajouter|ajoutes|ajoutez|ajoute|ajout[ée]e?s?|rajouter|rajoutes|rajoutez|rajoute|rajout[ée]e?s?|mettre|mets|mettez|mise?s?|enregistrer|enregistres|enregistrez|enregistre|enregistr[ée]e?s?|placer|places|placez|place|plac[ée]e?s?|stocker|stockes|stockez|stocke|stock[ée]e?s?|rentrer|rentres|rentrez|rentre|rentr[ée]e?s?|acheter|ach[èe]tes|achetez|ach[èe]te|achet[ée]e?s?|prendre|prends|prenez|prise?s?|commander|commandes|commandez|commande|command[ée]e?s?|recevoir|re[çc]ois|recevez|re[çc]ue?s?|ramener|ram[èe]nes|ramenez|ram[èe]ne|ramen[ée]e?s?|r[ée]cup[ée]rer|r[ée]cup[èe]res|r[ée]cup[èe]re|r[ée]cup[ée]r[ée]e?s?|trouver|trouves|trouvez|trouve|trouv[ée]e?s?|offrir|offerte?s?|acqu[ée]rir|acquise?s?|eu)(?=\s|$|[.,;!?…])\s*/i;

/**
 * Deterministically parses natural French voice commands for BOTH adding and removing bottles:
 * - "ajoutes 6 bouteilles de chateau chasse spleen 2025" -> action: 'add'
 * - "j'ai acheté six château margaux" -> action: 'add', quantity: 6
 * - "j'ai pris une caisse de 6 pomerol 2020" -> action: 'add', quantity: 6
 * - "supprime mes 6 chasse spleen 2025" -> action: 'remove'
 * - "j'ai bu deux bouteilles de margaux 2018 dans le casier droite" -> action: 'remove'
 */
export function parseVoiceCommandText(
  transcript: string,
  availableZones: string[] = []
): ParsedVoiceCommand {
  const rawTranscript = transcript.trim();
  if (!rawTranscript) {
    return {
      action: 'add',
      rawTranscript: '',
      quantity: 1,
      removeAll: false,
      vintage: null,
      bottleFormat: '75 cl',
      zoneHint: '',
      wineQuery: '',
    };
  }

  let working = rawTranscript
    .replace(/[’']/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/[.,;!?…]+$/g, '')
    .trim();

  // Extract optional target casier/zone clause, e.g. "dans le casier droite" / "du casier gauche"
  let zoneHint = '';
  const zoneRegex =
    /\b(?:dans\s+(?:le|la|l'|mon|ma)?\s*(?:casier|cave|zone|rayon|étagère|etagere)|du\s+(?:casier|rayon)|en\s+(?:casier|zone)|casier)\s+([a-zA-ZÀ-ÿ0-9\s-]{2,40})$/i;
  const zoneMatch = working.match(zoneRegex);
  if (zoneMatch) {
    const candidateRaw = zoneMatch[1].trim();
    const normCandidate = normalizeVoiceMatch(candidateRaw);
    const matchedZone = availableZones.find((z) => {
      const nz = normalizeVoiceMatch(z);
      return nz === normCandidate || nz.includes(normCandidate) || normCandidate.includes(nz);
    });
    zoneHint = matchedZone ?? candidateRaw;
    working = working.slice(0, zoneMatch.index).trim();
  }

  // Also check if an exact available zone name appears at the end after "dans / sur / au / du"
  if (!zoneHint && availableZones.length > 0) {
    const normWorking = normalizeVoiceMatch(working);
    for (const z of availableZones) {
      const nz = normalizeVoiceMatch(z);
      if (nz.length >= 4) {
        const suffixMatch = normWorking.match(
          new RegExp(`\\b(?:dans|sur|en|au|du)\\s+(?:le|la)?\\s*${nz.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
        );
        if (suffixMatch) {
          zoneHint = z;
          const cutPattern = new RegExp(`\\b(?:dans|sur|en|au|du)\\s+(?:le|la)?\\s*[^\\d]{2,${z.length + 12}}$`, 'i');
          working = working.replace(cutPattern, '').trim();
          break;
        }
      }
    }
  }

  // Detect bottle format (magnum / demi-bouteille / standard)
  let bottleFormat = '75 cl';
  if (/\bmagnums?\b/i.test(working)) {
    bottleFormat = '150 cl';
  } else if (/\bdemi[-\s]?bouteilles?\b/i.test(working)) {
    bottleFormat = '37,5 cl';
  } else if (/\bj[ée]roboams?\b/i.test(working)) {
    bottleFormat = '300 cl';
  }

  // Strip polite lead-in phrases & conversational subject pronouns ("j'ai", "on a", "je viens de", etc.)
  working = working
    .replace(
      /^(?:s'il\s+te\s+pla[îi]t\s+|merci\s+de\s+)?(?:tu\s+peux\s+|peux-tu\s+|pourrais-tu\s+|je\s+voudrais\s+|je\s+veux\s+|j'aimerais\s+|je\s+viens\s+d'|je\s+viens\s+de\s+|on\s+vient\s+d'|on\s+vient\s+de\s+|nous\s+venons\s+d'|nous\s+venons\s+de\s+|j'ai\s+|nous\s+avons\s+|on\s+a\s+)?/i,
      ''
    )
    .trim();

  // Detect add vs remove intent from leading verb
  let action: VoiceIntent = 'add';
  if (REMOVE_VERBS_REGEX.test(working)) {
    action = 'remove';
    working = working.replace(REMOVE_VERBS_REGEX, '').trim();
  } else if (ADD_VERBS_REGEX.test(working)) {
    action = 'add';
    working = working.replace(ADD_VERBS_REGEX, '').trim();
  } else if (
    /(?:^|\s)(?:supprimer?|supprim[ée]e?s?|enl[èe]ver?|enlev[ée]e?s?|retirer?|retir[ée]e?s?|sortir?|sortie?s?|consommer?|consomm[ée]e?s?|j'ai\s+bu|on\s+a\s+bu|d[ée]gust[ée]e?s?|vid[ée]e?s?|fini[es]?|termin[ée]e?s?|d[ée]stocker?)(?=\s|$|[.,;!?…])/i.test(
      rawTranscript
    )
  ) {
    action = 'remove';
  }

  // Detect "tous / toutes / tout" (e.g., "supprime tous mes chasse spleen 2025")
  let removeAll = false;
  if (/^(?:tous|toutes|tout)\b\s*/i.test(working)) {
    removeAll = true;
    working = working.replace(/^(?:tous|toutes|tout)\b\s*/i, '').trim();
  }

  // Strip possessives / definite articles after the verb ("supprime mes 6 ...", "enlève les 2 ...", "supprime mon ...")
  working = working.replace(/^(?:mes|mon|ma|nos|notre|les|le|la|l')\s+/i, '').trim();

  // Extract quantity expressions (cases, dozens, pairs, N×M, unit words, or bare leading number)
  let quantity = 1;
  const numberWordPattern = Object.keys(FRENCH_NUMBERS)
    .sort((a, b) => b.length - a.length)
    .join('|');

  const multiPackRegex = new RegExp(
    `^(\\d{1,2}|${numberWordPattern})\\s*(?:[x×]\\s*(\\d{1,2})|(?:caisses?|cartons?|coffrets?|lots?)\\s+(?:de|d')\\s*(\\d{1,2}|${numberWordPattern}))(?:\\s+(?:bouteilles?|flacons?|cols?))?(?:\\s+(?:de|d'))?\\s*`,
    'i'
  );
  const singlePackWithSizeRegex = new RegExp(
    `^(?:(demi[-\\s]?caisses?|demi[-\\s]?douzaines?)|(douzaines?)|(paires?|couples?)|(caisses?|cartons?|coffrets?|lots?))(?:\\s+(?:de|d')\\s*(\\d{1,2}|${numberWordPattern}))?(?:\\s+(?:bouteilles?|flacons?|cols?))?(?:\\s+(?:de|d'))?\\s*`,
    'i'
  );
  const multipliedUnitWordRegex = new RegExp(
    `^(\\d{1,2}|${numberWordPattern})\\s+(?:(demi[-\\s]?caisses?|demi[-\\s]?douzaines?)|(douzaines?)|(paires?|couples?)|(caisses?|cartons?))(?:\\s+(?:de|d'))?\\s*`,
    'i'
  );
  const qtyWithUnitRegex = new RegExp(
    `^(\\d{1,2}|${numberWordPattern})\\s+(?:demi[-\\s]?bouteilles?|bouteilles?|magnums?|j[ée]roboams?|cols?|flacons?)\\b(?:\\s+(?:de|d'))?\\s*`,
    'i'
  );

  const multiPackMatch = working.match(multiPackRegex);
  if (multiPackMatch) {
    const outerQty = parseFrenchQuantityToken(multiPackMatch[1]) ?? 1;
    const innerRaw = multiPackMatch[2] || multiPackMatch[3];
    const innerQty = innerRaw ? parseFrenchQuantityToken(innerRaw) ?? 6 : 6;
    quantity = outerQty * innerQty;
    working = working.slice(multiPackMatch[0].length).trim();
  } else {
    const multUnitMatch = working.match(multipliedUnitWordRegex);
    if (multUnitMatch) {
      const count = parseFrenchQuantityToken(multUnitMatch[1]) ?? 1;
      const unitSize = multUnitMatch[2] ? 6 : multUnitMatch[3] ? 12 : multUnitMatch[4] ? 2 : 6;
      quantity = count * unitSize;
      working = working.slice(multUnitMatch[0].length).trim();
    } else {
      const singlePackMatch = working.match(singlePackWithSizeRegex);
      if (singlePackMatch) {
        if (singlePackMatch[5]) {
          quantity = parseFrenchQuantityToken(singlePackMatch[5]) ?? 6;
        } else if (singlePackMatch[1]) {
          quantity = 6;
        } else if (singlePackMatch[2]) {
          quantity = 12;
        } else if (singlePackMatch[3]) {
          quantity = 2;
        } else {
          quantity = 6;
        }
        working = working.slice(singlePackMatch[0].length).trim();
      } else {
        const qtyUnitMatch = working.match(qtyWithUnitRegex);
        if (qtyUnitMatch) {
          const parsedQty = parseFrenchQuantityToken(qtyUnitMatch[1]);
          if (parsedQty !== null) {
            quantity = parsedQty;
          }
          working = working.slice(qtyUnitMatch[0].length).trim();
        } else if (/^(?:demi[-\s]?bouteilles?|bouteilles?|magnums?|j[ée]roboams?)\s+(?:de|d')\s*/i.test(working)) {
          working = working
            .replace(/^(?:demi[-\s]?bouteilles?|bouteilles?|magnums?|j[ée]roboams?)\s+(?:de|d')\s*/i, '')
            .trim();
        } else {
          // Check bare leading quantity: e.g. "six chateau margaux" or "6 chateau chasse spleen 2025"
          const bareQtyRegex = new RegExp(`^(\\d{1,2}|${numberWordPattern})(?:\\s+|$)(?:de\\s+|d')?(.+)$`, 'i');
          const bareMatch = working.match(bareQtyRegex);
          if (bareMatch) {
            const parsedQty = parseFrenchQuantityToken(bareMatch[1]);
            if (parsedQty !== null) {
              const afterQty = bareMatch[2].trim();
              // Handle "une caisse de 6 ..." / "une douzaine de ..." when preceded by "un" / "une"
              const packAfterOne = afterQty.match(singlePackWithSizeRegex);
              if (parsedQty === 1 && packAfterOne) {
                if (packAfterOne[5]) {
                  quantity = parseFrenchQuantityToken(packAfterOne[5]) ?? 6;
                } else if (packAfterOne[1]) {
                  quantity = 6;
                } else if (packAfterOne[2]) {
                  quantity = 12;
                } else if (packAfterOne[3]) {
                  quantity = 2;
                } else {
                  quantity = 6;
                }
                working = afterQty.slice(packAfterOne[0].length).trim();
              } else {
                quantity = parsedQty;
                working = afterQty;
              }
            }
          }
        }
      }
    }
  }

  // Strip leftover leading articles ("de", "d'", "du", "des", "le", "la", "les", "mes") if any
  working = working.replace(/^(?:de\s+|d'|du\s+|des\s+|le\s+|la\s+|les\s+|l'|mes\s+|mon\s+|ma\s+)/i, '').trim();

  // Extract 4-digit vintage year (1940 - 2035), preferring last valid year in phrase
  let vintage: number | null = null;
  const yearMatches = working.match(/\b(19[4-9]\d|20[0-3]\d)\b/g);
  if (yearMatches && yearMatches.length > 0) {
    vintage = Number(yearMatches[yearMatches.length - 1]);
  }

  // Remove isolated year + "millésime" word for cleaner wineQuery while keeping wine name intact
  let wineQuery = working
    .replace(/\bmill[ée]sime\b\s*/gi, '')
    .replace(/\b(19[4-9]\d|20[0-3]\d)\b/g, ' ')
    .replace(/[.,;!?…]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!wineQuery) {
    wineQuery = working || rawTranscript;
  }

  return {
    action,
    rawTranscript,
    quantity: Math.max(1, Math.min(99, quantity)),
    removeAll,
    vintage,
    bottleFormat,
    zoneHint,
    wineQuery,
  };
}

export function matchZoneFromHint(hint: string, zones: Array<{ nom: string }>): string {
  if (!hint || zones.length === 0) return '';
  const nh = normalizeVoiceMatch(hint);
  if (!nh) return '';
  const exact = zones.find((z) => normalizeVoiceMatch(z.nom) === nh);
  if (exact) return exact.nom;
  const partial = zones.find((z) => {
    const nz = normalizeVoiceMatch(z.nom);
    return nz.includes(nh) || nh.includes(nz);
  });
  return partial?.nom ?? '';
}

function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 3) return Math.abs(m - n);
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev;
      } else {
        dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
      }
      prev = temp;
    }
  }
  return dp[n];
}

function tokensFuzzyMatch(qTok: string, wTok: string): boolean {
  if (qTok === wTok) return true;
  if (qTok.length >= 4 && wTok.startsWith(qTok)) return true;
  if (wTok.length >= 4 && qTok.startsWith(wTok)) return true;
  const maxDist = qTok.length >= 7 ? 2 : qTok.length >= 4 ? 1 : 0;
  if (maxDist === 0) return false;
  return editDistance(qTok, wTok) <= maxDist;
}

export interface WineMatchCandidate {
  wine: Wine;
  score: number;
  vintageMatched: boolean;
  placedZones: string[];
}

export interface WineMatchResult {
  best: WineMatchCandidate | null;
  candidates: WineMatchCandidate[];
  confidentSingle: boolean;
  outOfStockMatch: Wine | null;
}

/**
 * Finds wines in the user's cellar matching a voice command query + optional vintage & casier hint.
 */
export function matchWinesForVoiceCommand(
  wines: Wine[],
  slots: CellarSlot[],
  params: { wineQuery: string; vintage?: number | null; zoneHint?: string }
): WineMatchResult {
  const normQuery = normalizeVoiceMatch(params.wineQuery);
  if (!normQuery) {
    return { best: null, candidates: [], confidentSingle: false, outOfStockMatch: null };
  }

  const rawQueryTokens = normQuery.split(' ').filter((t) => t.length >= 2);
  const meaningfulQueryTokens = rawQueryTokens.filter((t) => !GENERIC_WINE_TOKENS.has(t));
  const queryTokens = meaningfulQueryTokens.length > 0 ? meaningfulQueryTokens : rawQueryTokens;
  if (queryTokens.length === 0) {
    return { best: null, candidates: [], confidentSingle: false, outOfStockMatch: null };
  }

  const zonesByWine = new Map<string, string[]>();
  for (const s of slots) {
    const list = zonesByWine.get(s.idVin) ?? [];
    if (!list.includes(s.zoneName)) list.push(s.zoneName);
    zonesByWine.set(s.idVin, list);
  }

  const normZoneHint = params.zoneHint ? normalizeVoiceMatch(params.zoneHint) : '';

  const scoreWine = (wine: Wine): WineMatchCandidate | null => {
    const normNom = normalizeVoiceMatch(wine.nom);
    const normProd = normalizeVoiceMatch(wine.producteur);
    const normCuvee = normalizeVoiceMatch(wine.cuvee);
    const normApp = normalizeVoiceMatch(wine.appellation);
    const normReg = normalizeVoiceMatch(wine.region);

    const nomAndProdTokens = Array.from(
      new Set(
        `${normNom} ${normProd} ${normCuvee}`
          .split(' ')
          .filter((t) => t.length >= 2)
      )
    );
    const allTokens = Array.from(
      new Set(
        `${normNom} ${normProd} ${normCuvee} ${normApp} ${normReg}`
          .split(' ')
          .filter((t) => t.length >= 2)
      )
    );

    let matchedPrimary = 0;
    let matchedAny = 0;

    for (const qt of queryTokens) {
      if (nomAndProdTokens.some((wt) => tokensFuzzyMatch(qt, wt))) {
        matchedPrimary++;
        matchedAny++;
      } else if (allTokens.some((wt) => tokensFuzzyMatch(qt, wt))) {
        matchedAny++;
      }
    }

    const coverageAny = matchedAny / queryTokens.length;
    const coveragePrimary = matchedPrimary / queryTokens.length;
    const exactNom = normNom === normQuery;
    const phraseInNom = normNom.includes(normQuery) || `${normProd} ${normNom}`.includes(normQuery);

    if (!exactNom && !phraseInNom && coverageAny < 0.5) {
      return null;
    }

    let score = coverageAny * 65 + coveragePrimary * 25;
    if (exactNom) score += 110;
    else if (phraseInNom) score += 55;

    const vintageMatched = Boolean(params.vintage && wine.millesime === params.vintage);
    if (params.vintage) {
      if (wine.millesime === params.vintage) {
        score += 65;
      } else if (wine.millesime !== null) {
        score -= 45;
      } else {
        score -= 10;
      }
    }

    const placedZones = zonesByWine.get(wine.idVin) ?? [];
    if (
      normZoneHint &&
      placedZones.some((z) => {
        const nz = normalizeVoiceMatch(z);
        return nz === normZoneHint || nz.includes(normZoneHint) || normZoneHint.includes(nz);
      })
    ) {
      score += 18;
    }

    return {
      wine,
      score,
      vintageMatched,
      placedZones,
    };
  };

  const inStockCandidates = wines
    .filter((w) => w.stock > 0)
    .map(scoreWine)
    .filter((c): c is WineMatchCandidate => c !== null && c.score >= 30)
    .sort((a, b) => b.score - a.score || b.wine.stock - a.wine.stock);

  let outOfStockMatch: Wine | null = null;
  if (inStockCandidates.length === 0) {
    const emptyMatches = wines
      .filter((w) => w.stock <= 0)
      .map(scoreWine)
      .filter((c): c is WineMatchCandidate => c !== null && c.score >= 45)
      .sort((a, b) => b.score - a.score);
    outOfStockMatch = emptyMatches[0]?.wine ?? null;
  }

  const best = inStockCandidates[0] ?? null;
  let confidentSingle = false;
  if (best) {
    if (inStockCandidates.length === 1) {
      confidentSingle = best.score >= 55 && (!params.vintage || best.vintageMatched || best.wine.millesime === null);
    } else {
      const second = inStockCandidates[1];
      const gap = best.score - second.score;
      if (
        best.score >= 70 &&
        gap >= 25 &&
        (!params.vintage || best.vintageMatched || !second.vintageMatched)
      ) {
        confidentSingle = true;
      }
    }
  }

  return {
    best,
    candidates: inStockCandidates.slice(0, 6),
    confidentSingle,
    outOfStockMatch,
  };
}
