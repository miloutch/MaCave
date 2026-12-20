import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectCsvSeparator,
  parseCsvRows,
  parseFrenchNumber,
  getMaturityStatus,
  detectPlocFileKind,
  importPlocFiles,
  exportVinsCsv,
  exportCavesCsv,
  exportProducteursCsv,
  decodeCsvBytes,
  repairMojibakeText,
  repairCellarEncoding,
} from './plocParser';
import { computeCellarStats, buildCompactStockForSommelier } from './stats';
import { consumeOneBottle, moveBottleSlot, placeUnplacedBottle } from './cellarActions';
import { createEmptyCellar, createSeedCellar } from '../data/seedCellar';
import { getWinePhotoUrl } from './winePhoto';
import { countIncompleteWines, mergeBatchEnrichment } from './enrichment';

test('auto-detects semicolon vs comma separators accurately', () => {
  assert.equal(detectCsvSeparator('Nom du vin;Millésime;Degré\nMargaux;2016;"13,5"'), ';');
  assert.equal(detectCsvSeparator('Nom du vin,Millésime,Couleur\nMargaux,2016,Rouge'), ',');
});

test('parses French decimal formats and quoted fields', () => {
  assert.equal(parseFrenchNumber('13,5'), 13.5);
  assert.equal(parseFrenchNumber('45,00 €'), 45);
  assert.equal(parseFrenchNumber('17/20'), 17);
  assert.equal(parseFrenchNumber(''), null);

  const rows = parseCsvRows('Nom;Commentaire\n"Château A";"Notes de ""cassis""; très long"\nB;Simple');
  assert.equal(rows.length, 3);
  assert.equal(rows[1][1], 'Notes de "cassis"; très long');
});

test('classifies apogée maturity status accurately', () => {
  assert.equal(getMaturityStatus('2024 - 2030', 2026), 'peak');
  assert.equal(getMaturityStatus('2024 - 2026', 2026), 'to_drink');
  assert.equal(getMaturityStatus('2028 - 2036', 2026), 'wait');
  assert.equal(getMaturityStatus('2018 - 2022', 2026), 'past');
  assert.equal(getMaturityStatus('À boire', 2026), 'to_drink');
});

test('detects PLOC file kinds from headers', () => {
  assert.equal(detectPlocFileKind('export.csv', ['Nom', 'Ligne', 'Colonne', 'IdVin']), 'caves');
  assert.equal(detectPlocFileKind('export.csv', ['Nom', 'Contact principal', 'Code postal', 'IdContact']), 'producteurs');
  assert.equal(detectPlocFileKind('export.csv', ['Nom du vin', 'Millésime', 'Couleur', 'IdVin', 'IdContact']), 'vins');
});

test('imports 3 PLOC CSVs, links IdVin & IdContact, and calculates unplaced bottles', () => {
  const producteursCsv = [
    'Nom;Contact principal;Adresse;Complément;Code postal;Ville;Pays;Email;Site web;Téléphone;Portable;Fax;Commentaires;IdContact',
    'Domaine Test;Jean Test;1 Rue des Vignes;;21200;Beaune;France;jean@test.fr;;;;;;C99',
  ].join('\n');

  const vinsCsv = [
    "Nom du vin;Millésime;Couleur;Stock;Stock (en cave);Producteur;Pays;Région;Appellation;Cépages;Format de bouteille;Classement;Cuvée;Degré d'alcool;Référence;Tags;Apogée;T° de service;Estimation;Note;Commentaires;IdVin;IdContact;IdDocument;IdDocumentCouverture",
    'Beaune 1er Cru;2019;Rouge;3;1;;;Bourgogne;Beaune;Pinot Noir;75 cl;1er Cru;Les Bressandes;"13,5";REF1;garde;2025 - 2032;15°C;"65,50";17;Très fin;VIN1;C99;;',
  ].join('\n');

  const cavesCsv = [
    'Nom;Ligne;Colonne;Nom du vin;Millésime;IdVin',
    'Casier droite;1;1;;;',
    'Casier droite;2;3;Beaune 1er Cru;2019;VIN1',
  ].join('\n');

  const base = createEmptyCellar();
  const { data, summary } = importPlocFiles(base, {
    vinsCsv,
    cavesCsv,
    producteursCsv,
    mode: 'replace',
  });

  assert.equal(summary.zonesCreated, 1);
  assert.equal(summary.referencesImported, 1);
  assert.equal(summary.producersImported, 1);
  assert.equal(summary.bottlesPlaced, 1);
  assert.equal(summary.bottlesUnplaced, 2);

  assert.equal(data.zones[0].nom, 'Casier droite');
  assert.equal(data.zones[0].lignes, 2);
  assert.equal(data.zones[0].colonnes, 3);
  assert.equal(data.wines[0].producteur, 'Domaine Test');
  assert.equal(data.wines[0].degreAlcool, 13.5);
  assert.equal(data.wines[0].estimation, 65.5);
  assert.equal(data.slots[0].ligne, 2);
  assert.equal(data.slots[0].colonne, 3);
});

test('merge import preserves existing wines and adds new ones', () => {
  const seed = createSeedCellar();
  const initialCount = seed.wines.length;
  const vinsCsv = [
    'Nom du vin;Millésime;Couleur;Stock;Stock (en cave);Producteur;IdVin',
    'Gevrey-Chambertin;2020;Rouge;2;0;Domaine Armand;VIN-NEW',
  ].join('\n');
  const { data, summary } = importPlocFiles(seed, { vinsCsv, mode: 'merge' });
  assert.equal(data.wines.length, initialCount + 1);
  assert.equal(summary.referencesImported, 1);
  assert.ok(data.unplaced.some((u) => u.idVin === 'VIN-NEW'));
});

test('round-trips PLOC CSV export accurately', () => {
  const seed = createSeedCellar();
  const vinsOut = exportVinsCsv(seed);
  const cavesOut = exportCavesCsv(seed);
  const prodsOut = exportProducteursCsv(seed);

  const reimported = importPlocFiles(createEmptyCellar(), {
    vinsCsv: vinsOut,
    cavesCsv: cavesOut,
    producteursCsv: prodsOut,
    mode: 'replace',
  });

  assert.equal(reimported.data.wines.length, seed.wines.length);
  assert.equal(reimported.data.zones.length, seed.zones.length);
  assert.equal(reimported.data.slots.length, seed.slots.length);
  assert.equal(reimported.data.producers.length, seed.producers.length);
});

test('consumeOneBottle, moveBottleSlot, and placeUnplacedBottle update state consistently', () => {
  const seed = createSeedCellar();
  const initialTotal = computeCellarStats(seed, 2026).totalBottles;

  // Consume V001 from Casier droite L1 C1
  const consumed = consumeOneBottle(seed, 'V001', { zoneName: 'Casier droite', ligne: 1, colonne: 1 });
  assert.equal(computeCellarStats(consumed.data, 2026).totalBottles, initialTotal - 1);
  assert.equal(consumed.data.consumed.length, seed.consumed.length + 1);
  assert.equal(consumed.data.wines.find((w) => w.idVin === 'V001')?.stock, 2);

  // Move V001 L1 C2 -> L1 C1 (now empty)
  const moved = moveBottleSlot(
    consumed.data,
    { zoneName: 'Casier droite', ligne: 1, colonne: 2 },
    { zoneName: 'Casier droite', ligne: 1, colonne: 1 }
  );
  assert.equal(moved.moved, true);
  assert.ok(moved.data.slots.some((s) => s.zoneName === 'Casier droite' && s.ligne === 1 && s.colonne === 1));

  // Place first unplaced bottle into empty L1 C2
  const firstUnplaced = moved.data.unplaced[0];
  assert.ok(firstUnplaced);
  const placed = placeUnplacedBottle(moved.data, firstUnplaced.id, {
    zoneName: 'Casier droite',
    ligne: 1,
    colonne: 2,
  });
  assert.equal(placed.placed, true);
  assert.equal(placed.data.unplaced.length, moved.data.unplaced.length - 1);

  // Compact sommelier stock excludes zero-stock wines
  const readyStock = buildCompactStockForSommelier(placed.data, 'ready', 2026);
  assert.ok(readyStock.length > 0);
  assert.ok(readyStock.every((item) => item.stock > 0));
});

test('decodeCsvBytes handles Windows-1252 French Excel exports and BOMs', () => {
  // Encode French characters using Windows-1252 byte values
  const win1252Map: Record<string, number> = {
    'é': 0xe9,
    'â': 0xe2,
    '°': 0xb0,
    '’': 0x92,
  };
  const sample = 'Nom du vin;Millésime;Région;Cépages;T° de service;Note\nChâteau d’Issan;2018;Bordeaux;Cabernet;16-17°C;Rosé';
  const bytes = new Uint8Array(sample.length);
  for (let i = 0; i < sample.length; i++) {
    const ch = sample[i];
    bytes[i] = win1252Map[ch] ?? ch.charCodeAt(0);
  }
  const decoded = decodeCsvBytes(bytes.buffer);
  assert.equal(decoded.encoding, 'Windows-1252');
  assert.ok(decoded.text.includes('Château d’Issan'));
  assert.ok(decoded.text.includes('Millésime'));
  assert.ok(decoded.text.includes('Région'));
  assert.ok(decoded.text.includes('Cépages'));
  assert.ok(decoded.text.includes('16-17°C'));
  assert.ok(decoded.text.includes('Rosé'));

  // UTF-8 BOM
  const utf8Body = new TextEncoder().encode('Nom;Couleur\nChâteau;Rouge');
  const withBom = new Uint8Array(3 + utf8Body.length);
  withBom.set([0xef, 0xbb, 0xbf], 0);
  withBom.set(utf8Body, 3);
  const bomDecoded = decodeCsvBytes(withBom.buffer);
  assert.equal(bomDecoded.encoding, 'UTF-8 (BOM)');
  assert.ok(bomDecoded.text.startsWith('Nom;Couleur'));
});

test('repairMojibakeText and repairCellarEncoding fix double-encoded UTF-8 and U+FFFD chars', () => {
  assert.equal(repairMojibakeText('ChÃ¢teau Margaux'), 'Château Margaux');
  assert.equal(repairMojibakeText('MillÃ©sime 2019 Â° â€™'), 'Millésime 2019 ° ’');
  assert.equal(repairMojibakeText('Cht\uFFFDau Saint-\uFFFDmilion'), 'Château Saint-Émilion');
  assert.equal(repairMojibakeText('16\uFFFDC d\uFFFDalcool'), '16°C d’alcool');

  const broken = createEmptyCellar();
  broken.wines.push({
    idVin: 'W-MOJ',
    idContact: '',
    nom: 'ChÃ¢teau Saint-\uFFFDmilion',
    millesime: 2018,
    couleur: 'Rouge',
    stock: 2,
    stockEnCave: 2,
    producteur: '',
    pays: 'France',
    region: 'RÃ©gion Bordeaux',
    appellation: '',
    cepages: '',
    formatBouteille: '75 cl',
    classement: '',
    cuvee: '',
    degreAlcool: null,
    reference: '',
    tags: '',
    apogee: '',
    tempService: '16\uFFFDC',
    estimation: null,
    note: null,
    commentaires: '',
    idDocument: '',
    idDocumentCouverture: '',
  });
  const repaired = repairCellarEncoding(broken);
  assert.ok(repaired.fixedCount >= 2);
  assert.equal(repaired.data.wines[0].nom, 'Château Saint-Émilion');
  assert.equal(repaired.data.wines[0].tempService, '16°C');
});

test('importPlocFiles auto-creates stub wines for orphan Caves.csv slots', () => {
  const cavesCsv = [
    'Nom;Ligne;Colonne;Nom du vin;Millésime;IdVin',
    'Casier cave;1;1;Champagne Bollinger Special Cuvée;2016;ORPH-1',
  ].join('\n');

  const { data, summary } = importPlocFiles(createEmptyCellar(), {
    cavesCsv,
    mode: 'replace',
  });

  assert.equal(summary.zonesCreated, 1);
  assert.equal(summary.bottlesPlaced, 1);
  assert.equal(data.wines.length, 1);
  assert.equal(data.wines[0].idVin, 'ORPH-1');
  assert.equal(data.wines[0].nom, 'Champagne Bollinger Special Cuvée');
  assert.equal(data.wines[0].millesime, 2016);
});

test('getWinePhotoUrl infers bottle style from name even with default Rouge color', () => {
  const champ = getWinePhotoUrl({
    nom: 'Champagne Billecart-Salmon Brut',
    couleur: 'Rouge',
    region: '',
    appellation: '',
    cepages: '',
  });
  assert.ok(champ.includes('champagne'));

  const chablis = getWinePhotoUrl({
    nom: 'Chablis 1er Cru Montmains',
    couleur: 'Rouge',
    region: '',
    appellation: '',
    cepages: '',
  });
  assert.ok(chablis.includes('white'));

  const sauternes = getWinePhotoUrl({
    nom: 'Château Rieussec Sauternes',
    couleur: 'Rouge',
    region: '',
    appellation: '',
    cepages: '',
  });
  assert.ok(sauternes.includes('sauternes'));

  const bdx = getWinePhotoUrl({
    nom: 'Château Lynch-Bages Pauillac',
    couleur: 'Rouge',
    region: '',
    appellation: '',
    cepages: '',
  });
  assert.ok(bdx.includes('bordeaux'));

  const rauzan = getWinePhotoUrl({
    nom: 'Château Rauzan-Ségla',
    couleur: 'Rouge',
    region: 'Bordeaux',
    appellation: 'Margaux',
    cepages: 'Cabernet Sauvignon, Merlot, Petit Verdot',
  });
  assert.ok(rauzan.includes('bordeaux'), `expected bordeaux bottle, got ${rauzan}`);

  const grandCruRed = getWinePhotoUrl({
    nom: 'Château Pichon Baron Grand Cru Classé',
    couleur: 'Rouge',
    region: 'Bordeaux',
    appellation: 'Pauillac',
    cepages: 'Cabernet Sauvignon, Merlot',
  });
  assert.ok(grandCruRed.includes('bordeaux'), `expected bordeaux bottle, got ${grandCruRed}`);
});

test('mergeBatchEnrichment fills missing fields without overwriting existing data by default', () => {
  const wine = {
    idVin: 'W1',
    idContact: '',
    nom: 'Château Talbot',
    millesime: 2018,
    couleur: 'Rouge' as const,
    stock: 2,
    stockEnCave: 2,
    producteur: 'Domaine Déjà Saisi',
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
  assert.equal(countIncompleteWines([wine]), 1);

  const item = {
    idVin: 'W1',
    producer: 'Autre Producteur IA',
    cuvee: 'Grand Vin',
    appellation: 'Saint-Julien',
    region: 'Bordeaux',
    country: 'France',
    color: 'Rouge' as const,
    vintage: 2018,
    grapes: 'Cabernet Sauvignon, Merlot',
    alcohol: '13,5%',
    drink_window: '2024 - 2036',
    serving_temp: '16-17°C',
    decanting_advice: 'Carafage 1h',
    style_notes: 'Structuré et cassis.',
    food_pairings: ['Entrecôte'],
    estimation_note: 'Environ 65 €',
    estimated_price_eur: 65,
  };

  const merged = mergeBatchEnrichment(wine, item, false);
  assert.equal(merged.producteur, 'Domaine Déjà Saisi');
  assert.equal(merged.region, 'Bordeaux');
  assert.equal(merged.appellation, 'Saint-Julien');
  assert.equal(merged.degreAlcool, 13.5);
  assert.equal(merged.estimation, 65);
  assert.equal(merged.aiEnriched, true);
  assert.equal(countIncompleteWines([merged]), 0);

  const overwritten = mergeBatchEnrichment(wine, item, true);
  assert.equal(overwritten.producteur, 'Autre Producteur IA');
});
