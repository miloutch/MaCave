import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allocateBatchSlots,
  applyBatchScanToCellar,
  batchSlotKey,
} from './batchPlacement';
import type { CellarData, CellarSlot, CellarZone, Wine } from '../types/cellar';

function makeWine(overrides: Partial<Wine> & Pick<Wine, 'idVin' | 'nom'>): Wine {
  return {
    idContact: '',
    millesime: 2018,
    couleur: 'Rouge',
    stock: 1,
    stockEnCave: 0,
    producteur: 'Domaine Test',
    pays: 'France',
    region: 'Bordeaux',
    appellation: 'Margaux',
    cepages: 'Cabernet Sauvignon',
    formatBouteille: '75 cl',
    classement: '',
    cuvee: '',
    degreAlcool: 13.5,
    reference: '',
    tags: '',
    apogee: '2025 - 2035',
    tempService: '16-17°C',
    estimation: 50,
    note: null,
    commentaires: '',
    idDocument: '',
    idDocumentCouverture: '',
    ...overrides,
  };
}

function makeEmptyCellar(zones: CellarZone[], wines: Wine[] = [], slots: CellarSlot[] = []): CellarData {
  return {
    version: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    wines,
    producers: [],
    zones,
    slots,
    unplaced: [],
    consumed: [],
  };
}

test('allocateBatchSlots assigns non-overlapping grouped slots across multiple wines', () => {
  const zones: CellarZone[] = [
    { id: 'z1', nom: 'Casier droite', lignes: 3, colonnes: 4 },
  ];
  const existing: CellarSlot[] = [
    { zoneName: 'Casier droite', ligne: 1, colonne: 1, idVin: 'old', nomDuVin: 'Old', millesime: 2015 },
  ];

  const allocation = allocateBatchSlots(
    zones,
    existing,
    [
      { id: 'a', quantity: 3, preferredZoneName: 'Casier droite' },
      { id: 'b', quantity: 4, preferredZoneName: 'Casier droite' },
      { id: 'c', quantity: 2, preferredZoneName: 'Casier droite' },
    ],
    'Casier droite'
  );

  const a = allocation.get('a')!;
  const b = allocation.get('b')!;
  const c = allocation.get('c')!;
  assert.equal(a.slots.length, 3);
  assert.equal(b.slots.length, 4);
  assert.equal(c.slots.length, 2);
  assert.equal(a.overflowCount, 0);
  assert.equal(b.overflowCount, 0);
  assert.equal(c.overflowCount, 0);

  const allKeys = [...a.slots, ...b.slots, ...c.slots].map(batchSlotKey);
  assert.equal(new Set(allKeys).size, 9);
  assert.equal(allKeys.includes('Casier droite::1::1'), false);
});

test('allocateBatchSlots spills into secondary zone and tracks overflow when cellar is full', () => {
  const zones: CellarZone[] = [
    { id: 'z1', nom: 'Zone A', lignes: 1, colonnes: 2 },
    { id: 'z2', nom: 'Zone B', lignes: 1, colonnes: 2 },
  ];

  const allocation = allocateBatchSlots(
    zones,
    [],
    [
      { id: 'a', quantity: 3, preferredZoneName: 'Zone A' },
      { id: 'b', quantity: 3, preferredZoneName: 'Zone A' },
    ],
    'Zone A'
  );

  const a = allocation.get('a')!;
  const b = allocation.get('b')!;
  assert.equal(a.slots.length, 3);
  assert.equal(a.overflowCount, 0);
  assert.equal(b.slots.length, 1);
  assert.equal(b.overflowCount, 2);

  const allKeys = [...a.slots, ...b.slots].map(batchSlotKey);
  assert.equal(new Set(allKeys).size, 4);
});

test('allocateBatchSlots honors manual locks before auto-allocating remaining wines', () => {
  const zones: CellarZone[] = [
    { id: 'z1', nom: 'Casier A', lignes: 2, colonnes: 3 },
  ];

  const allocation = allocateBatchSlots(
    zones,
    [],
    [
      { id: 'auto1', quantity: 3, preferredZoneName: 'Casier A' },
      {
        id: 'locked',
        quantity: 2,
        manualLocked: true,
        manualSlots: [
          { zoneName: 'Casier A', ligne: 1, colonne: 1 },
          { zoneName: 'Casier A', ligne: 1, colonne: 2 },
        ],
      },
    ],
    'Casier A'
  );

  const locked = allocation.get('locked')!;
  const auto1 = allocation.get('auto1')!;
  assert.deepEqual(
    locked.slots.map(batchSlotKey),
    ['Casier A::1::1', 'Casier A::1::2']
  );
  assert.equal(auto1.slots.length, 3);
  const overlap = auto1.slots.filter((s) =>
    locked.slots.some((l) => batchSlotKey(l) === batchSlotKey(s))
  );
  assert.equal(overlap.length, 0);
});

test('applyBatchScanToCellar merges duplicates, inserts new wines, and keeps unplaced overflow', () => {
  const zones: CellarZone[] = [{ id: 'z1', nom: 'Casier droite', lignes: 2, colonnes: 4 }];
  const existingWine = makeWine({ idVin: 'V-EXIST', nom: 'Château Margaux', stock: 2, stockEnCave: 2 });
  const existingSlots: CellarSlot[] = [
    { zoneName: 'Casier droite', ligne: 1, colonne: 1, idVin: 'V-EXIST', nomDuVin: 'Château Margaux', millesime: 2018 },
    { zoneName: 'Casier droite', ligne: 1, colonne: 2, idVin: 'V-EXIST', nomDuVin: 'Château Margaux', millesime: 2018 },
  ];
  const cellar = makeEmptyCellar(zones, [existingWine], existingSlots);

  const summary = applyBatchScanToCellar(cellar, [
    {
      wine: makeWine({ idVin: 'V-TEMP-1', nom: 'Château Margaux', stock: 2 }),
      existingWineId: 'V-EXIST',
      selectedSlots: [
        { zoneName: 'Casier droite', ligne: 1, colonne: 3 },
        { zoneName: 'Casier droite', ligne: 1, colonne: 4 },
      ],
    },
    {
      wine: makeWine({ idVin: 'V-NEW-1', nom: 'Meursault Les Narvaux', couleur: 'Blanc', millesime: 2021, stock: 3 }),
      selectedSlots: [
        { zoneName: 'Casier droite', ligne: 2, colonne: 1 },
        { zoneName: 'Casier droite', ligne: 2, colonne: 2 },
      ],
    },
    // Same new wine scanned twice in same delivery should merge instead of duplicating
    {
      wine: makeWine({ idVin: 'V-NEW-2', nom: 'Meursault Les Narvaux', couleur: 'Blanc', millesime: 2021, stock: 1 }),
      selectedSlots: [{ zoneName: 'Casier droite', ligne: 2, colonne: 3 }],
    },
  ]);

  assert.equal(summary.totalBottlesAdded, 6);
  assert.equal(summary.totalPlaced, 5);
  assert.equal(summary.totalUnplaced, 1);
  assert.equal(summary.wineReferencesAffected, 2);
  assert.equal(summary.firstPlacedZoneName, 'Casier droite');

  assert.equal(summary.data.wines.length, 2);
  const margaux = summary.data.wines.find((w) => w.idVin === 'V-EXIST')!;
  const meursault = summary.data.wines.find((w) => w.nom === 'Meursault Les Narvaux')!;
  assert.equal(margaux.stock, 4);
  assert.equal(margaux.stockEnCave, 4);
  assert.equal(meursault.stock, 4);
  assert.equal(meursault.stockEnCave, 3);
  assert.equal(summary.data.unplaced.length, 1);
});
