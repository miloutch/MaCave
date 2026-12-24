import test from 'node:test';
import assert from 'node:assert/strict';
import {
  planMultiBottleMove,
  moveMultipleBottleSlots,
  removeMultipleSlots,
  multiSlotKey,
} from './multiSlotActions';
import type { CellarData, CellarSlot, CellarZone, Wine } from '../types/cellar';

function makeWine(idVin: string, nom: string, stock: number): Wine {
  return {
    idVin,
    idContact: '',
    nom,
    millesime: 2019,
    couleur: 'Rouge',
    stock,
    stockEnCave: stock,
    producteur: 'Domaine Test',
    pays: 'France',
    region: 'Bordeaux',
    appellation: 'Saint-Julien',
    cepages: 'Cabernet',
    formatBouteille: '75 cl',
    classement: '',
    cuvee: '',
    degreAlcool: 13.5,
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
}

function makeCellar(zones: CellarZone[], wines: Wine[], slots: CellarSlot[]): CellarData {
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

test('planMultiBottleMove refuses moving 3 bottles into a zone with only 2 free slots', () => {
  const zones: CellarZone[] = [
    { id: 'z1', nom: 'Casier A', lignes: 2, colonnes: 3 },
    { id: 'z2', nom: 'Armoire', lignes: 1, colonnes: 4 },
  ];
  const slots: CellarSlot[] = [
    { zoneName: 'Casier A', ligne: 1, colonne: 1, idVin: 'w1', nomDuVin: 'Vin 1', millesime: 2019 },
    { zoneName: 'Casier A', ligne: 1, colonne: 2, idVin: 'w1', nomDuVin: 'Vin 1', millesime: 2019 },
    { zoneName: 'Casier A', ligne: 1, colonne: 3, idVin: 'w1', nomDuVin: 'Vin 1', millesime: 2019 },
    { zoneName: 'Armoire', ligne: 1, colonne: 1, idVin: 'w2', nomDuVin: 'Vin 2', millesime: 2020 },
    { zoneName: 'Armoire', ligne: 1, colonne: 2, idVin: 'w2', nomDuVin: 'Vin 2', millesime: 2020 },
  ];

  const plan = planMultiBottleMove(
    zones,
    slots,
    [
      { zoneName: 'Casier A', ligne: 1, colonne: 1 },
      { zoneName: 'Casier A', ligne: 1, colonne: 2 },
      { zoneName: 'Casier A', ligne: 1, colonne: 3 },
    ],
    { zoneName: 'Armoire', ligne: 1, colonne: 3 }
  );

  assert.equal(plan.ok, false);
  if (!plan.ok) {
    assert.equal(plan.code, 'INSUFFICIENT_ZONE_CAPACITY');
    assert.equal(plan.availableCount, 2);
    assert.equal(plan.requiredCount, 3);
    assert.match(plan.message, /seulement 2 places libres/i);
  }
});

test('planMultiBottleMove refuses moving 3 bottles into an isolated 2-slot pocket', () => {
  const zones: CellarZone[] = [{ id: 'z1', nom: 'Casier A', lignes: 2, colonnes: 4 }];
  const slots: CellarSlot[] = [
    // 3 moving bottles at L2 C1..C3
    { zoneName: 'Casier A', ligne: 2, colonne: 1, idVin: 'w1', nomDuVin: 'Vin 1', millesime: 2019 },
    { zoneName: 'Casier A', ligne: 2, colonne: 2, idVin: 'w1', nomDuVin: 'Vin 1', millesime: 2019 },
    { zoneName: 'Casier A', ligne: 2, colonne: 3, idVin: 'w1', nomDuVin: 'Vin 1', millesime: 2019 },
    // Wall isolating an isolated 2-slot pocket at L1 C1..C2 (L1 C3 blocked, L2 C1..C3 freed)
    // Put blockers around L1 C1..C2 in a 3-row rack: use blockers on L1C3, L2C1, L2C2!
  ];
  const isolatedZones: CellarZone[] = [{ id: 'z1', nom: 'Casier A', lignes: 3, colonnes: 4 }];
  const isolatedSlots: CellarSlot[] = [
    // Moving 3 bottles from L3 C1..C3
    { zoneName: 'Casier A', ligne: 3, colonne: 1, idVin: 'w1', nomDuVin: 'Vin 1', millesime: 2019 },
    { zoneName: 'Casier A', ligne: 3, colonne: 2, idVin: 'w1', nomDuVin: 'Vin 1', millesime: 2019 },
    { zoneName: 'Casier A', ligne: 3, colonne: 3, idVin: 'w1', nomDuVin: 'Vin 1', millesime: 2019 },
    // Blockers creating a 2-slot pocket at L1 C1..C2 (while L1 C4 and L3 C1..C3 are free)
    { zoneName: 'Casier A', ligne: 1, colonne: 3, idVin: 'b', nomDuVin: 'B', millesime: 2018 },
    { zoneName: 'Casier A', ligne: 2, colonne: 1, idVin: 'b', nomDuVin: 'B', millesime: 2018 },
    { zoneName: 'Casier A', ligne: 2, colonne: 2, idVin: 'b', nomDuVin: 'B', millesime: 2018 },
  ];
  assert.ok(zones && slots);

  const plan = planMultiBottleMove(
    isolatedZones,
    isolatedSlots,
    [
      { zoneName: 'Casier A', ligne: 3, colonne: 1 },
      { zoneName: 'Casier A', ligne: 3, colonne: 2 },
      { zoneName: 'Casier A', ligne: 3, colonne: 3 },
    ],
    { zoneName: 'Casier A', ligne: 1, colonne: 1 }
  );

  assert.equal(plan.ok, false);
  if (!plan.ok) {
    assert.equal(plan.code, 'INSUFFICIENT_LOCAL_SPACE');
    assert.equal(plan.availableCount, 2);
    assert.match(plan.message, /seulement 2 places libres groupées/i);
  }
});

test('moveMultipleBottleSlots allows overlapping shift right on the same row atomically', () => {
  const zones: CellarZone[] = [{ id: 'z1', nom: 'Casier A', lignes: 1, colonnes: 5 }];
  const w1 = makeWine('w1', 'Margaux', 3);
  const slots: CellarSlot[] = [
    { zoneName: 'Casier A', ligne: 1, colonne: 1, idVin: 'w1', nomDuVin: 'Margaux', millesime: 2019 },
    { zoneName: 'Casier A', ligne: 1, colonne: 2, idVin: 'w1', nomDuVin: 'Margaux', millesime: 2019 },
    { zoneName: 'Casier A', ligne: 1, colonne: 3, idVin: 'w1', nomDuVin: 'Margaux', millesime: 2019 },
  ];
  const cellar = makeCellar(zones, [w1], slots);
  const sources = [
    { zoneName: 'Casier A', ligne: 1, colonne: 1 },
    { zoneName: 'Casier A', ligne: 1, colonne: 2 },
    { zoneName: 'Casier A', ligne: 1, colonne: 3 },
  ];

  const plan = planMultiBottleMove(zones, slots, sources, { zoneName: 'Casier A', ligne: 1, colonne: 2 });
  assert.equal(plan.ok, true);
  if (plan.ok) {
    const moved = moveMultipleBottleSlots(cellar, sources, plan.targets);
    assert.equal(moved.ok, true);
    if (moved.ok) {
      assert.deepEqual(
        moved.data.slots.map(multiSlotKey).sort(),
        ['Casier A::1::2', 'Casier A::1::3', 'Casier A::1::4']
      );
    }
  }
});

test('moveMultipleBottleSlots rejects collision with non-moving bottle and wrong target count', () => {
  const zones: CellarZone[] = [{ id: 'z1', nom: 'Casier A', lignes: 1, colonnes: 4 }];
  const cellar = makeCellar(
    zones,
    [makeWine('w1', 'Margaux', 2), makeWine('w2', 'Pauillac', 1)],
    [
      { zoneName: 'Casier A', ligne: 1, colonne: 1, idVin: 'w1', nomDuVin: 'Margaux', millesime: 2019 },
      { zoneName: 'Casier A', ligne: 1, colonne: 2, idVin: 'w1', nomDuVin: 'Margaux', millesime: 2019 },
      { zoneName: 'Casier A', ligne: 1, colonne: 3, idVin: 'w2', nomDuVin: 'Pauillac', millesime: 2019 },
    ]
  );

  const countErr = moveMultipleBottleSlots(
    cellar,
    [
      { zoneName: 'Casier A', ligne: 1, colonne: 1 },
      { zoneName: 'Casier A', ligne: 1, colonne: 2 },
    ],
    [{ zoneName: 'Casier A', ligne: 1, colonne: 4 }]
  );
  assert.equal(countErr.ok, false);
  if (!countErr.ok) assert.equal(countErr.code, 'COUNT_MISMATCH');

  const occErr = moveMultipleBottleSlots(
    cellar,
    [
      { zoneName: 'Casier A', ligne: 1, colonne: 1 },
      { zoneName: 'Casier A', ligne: 1, colonne: 2 },
    ],
    [
      { zoneName: 'Casier A', ligne: 1, colonne: 3 },
      { zoneName: 'Casier A', ligne: 1, colonne: 4 },
    ]
  );
  assert.equal(occErr.ok, false);
  if (!occErr.ok) assert.equal(occErr.code, 'TARGET_OCCUPIED');
});

test('removeMultipleSlots supports consumed history and clean deletion without history', () => {
  const zones: CellarZone[] = [{ id: 'z1', nom: 'Casier A', lignes: 1, colonnes: 4 }];
  const cellar = makeCellar(
    zones,
    [makeWine('w1', 'Margaux', 3)],
    [
      { zoneName: 'Casier A', ligne: 1, colonne: 1, idVin: 'w1', nomDuVin: 'Margaux', millesime: 2019 },
      { zoneName: 'Casier A', ligne: 1, colonne: 2, idVin: 'w1', nomDuVin: 'Margaux', millesime: 2019 },
      { zoneName: 'Casier A', ligne: 1, colonne: 3, idVin: 'w1', nomDuVin: 'Margaux', millesime: 2019 },
    ]
  );

  const consumedRes = removeMultipleSlots(
    cellar,
    [
      { zoneName: 'Casier A', ligne: 1, colonne: 1 },
      { zoneName: 'Casier A', ligne: 1, colonne: 2 },
    ],
    'consumed'
  );
  assert.equal(consumedRes.removedSlots.length, 2);
  assert.equal(consumedRes.data.slots.length, 1);
  assert.equal(consumedRes.data.wines[0].stock, 1);
  assert.equal(consumedRes.data.consumed.length, 2);

  const deleteRes = removeMultipleSlots(
    cellar,
    [
      { zoneName: 'Casier A', ligne: 1, colonne: 1 },
      { zoneName: 'Casier A', ligne: 1, colonne: 2 },
    ],
    'delete'
  );
  assert.equal(deleteRes.removedSlots.length, 2);
  assert.equal(deleteRes.data.slots.length, 1);
  assert.equal(deleteRes.data.wines[0].stock, 1);
  assert.equal(deleteRes.data.consumed.length, 0);
});
