export type WineColor =
  | 'Rouge'
  | 'Blanc'
  | 'Rosé'
  | 'Effervescent'
  | 'Liquoreux';

export type MaturityStatus = 'to_drink' | 'peak' | 'wait' | 'past' | 'unknown';

export interface Producer {
  idContact: string;
  nom: string;
  contactPrincipal: string;
  adresse: string;
  complement: string;
  codePostal: string;
  ville: string;
  pays: string;
  email: string;
  siteWeb: string;
  telephone: string;
  portable: string;
  fax: string;
  commentaires: string;
}

export interface Wine {
  idVin: string;
  idContact: string;
  nom: string;
  millesime: number | null;
  couleur: WineColor;
  stock: number;
  stockEnCave: number;
  producteur: string;
  pays: string;
  region: string;
  appellation: string;
  cepages: string;
  formatBouteille: string;
  classement: string;
  cuvee: string;
  degreAlcool: number | null;
  reference: string;
  tags: string;
  apogee: string;
  tempService: string;
  estimation: number | null;
  estimationSourceLabel?: string;
  estimationSourceUrl?: string;
  estimationUpdatedAt?: string;
  estimationOffersCount?: number;
  prixAchat?: number | null;
  note: number | null;
  commentaires: string;
  idDocument: string;
  idDocumentCouverture: string;
  photoUrl?: string;
  photoSource?: 'manual' | 'web' | 'studio';
  photoSourceDomain?: string;
  // Metadata for AI-assisted enrichment
  aiEnriched?: boolean;
  aiDecantingAdvice?: string;
  aiStyleNotes?: string;
  aiFoodPairings?: string[];
  aiEstimationNote?: string;
}

export interface CellarSlot {
  zoneName: string;
  ligne: number; // 1-indexed
  colonne: number; // 1-indexed
  idVin: string;
  nomDuVin: string;
  millesime: number | null;
}

export interface CellarZone {
  id: string;
  nom: string;
  lignes: number;
  colonnes: number;
  description?: string;
}

export interface UnplacedBottle {
  id: string;
  idVin: string;
  nomDuVin: string;
  millesime: number | null;
}

export interface ConsumedEntry {
  id: string;
  idVin: string;
  nomDuVin: string;
  producteur: string;
  millesime: number | null;
  couleur: WineColor;
  appellation: string;
  region: string;
  dateConsommation: string; // ISO date string
  emplacement?: string;
  originalSlot?: {
    zoneName: string;
    ligne: number;
    colonne: number;
  };
  noteDegustation?: string;
  noteDegustationScore?: number | null;
}

export interface CellarData {
  version: number;
  updatedAt: string;
  wines: Wine[];
  producers: Producer[];
  zones: CellarZone[];
  slots: CellarSlot[];
  unplaced: UnplacedBottle[];
  consumed: ConsumedEntry[];
}

export type ImportMode = 'replace' | 'merge';

export interface ImportSummary {
  mode: ImportMode;
  zonesCreated: number;
  referencesImported: number;
  producersImported: number;
  bottlesPlaced: number;
  bottlesUnplaced: number;
  warnings: string[];
}

export interface GeminiWineEnrichment {
  producer: string;
  cuvee: string;
  appellation: string;
  region: string;
  country: string;
  color: WineColor;
  vintage: number | null;
  grapes: string;
  alcohol: string;
  drink_window: string;
  serving_temp: string;
  decanting_advice: string;
  style_notes: string;
  food_pairings: string[];
  estimation_note: string;
}

export interface GeminiBatchEnrichmentItem extends GeminiWineEnrichment {
  idVin: string;
  estimated_price_eur: number | null;
}

export interface GeminiVoiceParseResult {
  action?: 'add' | 'remove';
  quantity: number;
  wine_query: string;
  zone_hint: string;
  bottle_format: string;
  wine_info: GeminiWineEnrichment & {
    estimated_price_eur: number | null;
  };
}

export interface SommelierPairing {
  idVin: string;
  nom: string;
  millesime: number | null;
  match_level: 'Accord parfait' | 'Bel accord' | 'Option audacieuse';
  reason: string;
  serving_temp: string;
  decanting_advice: string;
  tip: string;
}

export interface SommelierResult {
  dish_summary: string;
  pairings: SommelierPairing[];
  general_note: string;
}

export interface CompactStockItem {
  idVin: string;
  nom: string;
  producteur: string;
  millesime: number | null;
  couleur: WineColor;
  region: string;
  appellation: string;
  cepages: string;
  apogee: string;
  statut: string;
  stock: number;
  emplacements: string[];
}

export interface WineFilterPreset {
  zone?: string;
  color?: WineColor | '';
  region?: string;
  maturity?: MaturityStatus | '';
  nonce: number;
}

export type AppTab = 'cave' | 'recherche' | 'sommelier' | 'stats' | 'outils';
