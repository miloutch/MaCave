import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBottlePhotoQuery,
  buildCavisteQuery,
  cleanPlocSearchTerm,
  scorePhotoCandidate,
  tokenizeForMatch,
  validateSafeExternalUrl,
} from './winePhotoFinder';

test('buildBottlePhotoQuery deduplicates shared producer and wine tokens', () => {
  const q1 = buildBottlePhotoQuery({
    nom: 'Château Rauzan-Ségla',
    producteur: 'Château Rauzan-Ségla',
    millesime: 2016,
    appellation: 'Margaux',
  });
  assert.equal(q1, 'Château Rauzan-Ségla Margaux 2016 bouteille vin');

  const q2 = buildBottlePhotoQuery({
    nom: 'Côte-Rôtie Brune et Blonde',
    producteur: 'E. Guigal',
    millesime: 2019,
  });
  assert.ok(q2.includes('Guigal'));
  assert.ok(q2.includes('Côte-Rôtie Brune et Blonde'));
  assert.ok(q2.includes('2019'));
});

test('scorePhotoCandidate prefers exact real wine bottle/label domains and rejects stock sites & unsupported formats', () => {
  const wine = {
    nom: 'Château Rauzan-Ségla',
    producteur: 'Château Rauzan-Ségla',
    millesime: 2016,
    appellation: 'Margaux',
  };

  const goodLabel = scorePhotoCandidate(
    {
      title: 'Château Rauzan-Ségla Margaux 2016',
      imageUrl: 'https://www.idealwine.com/media/rauzan-segla-2016.jpg',
      sourceUrl: 'https://www.idealwine.com/fr/rauzan-segla-2016',
      width: 800,
      height: 1200,
    },
    wine
  );

  const landscapeArticle = scorePhotoCandidate(
    {
      title: 'Vignoble de Bordeaux',
      imageUrl: 'https://example.com/vineyard.jpg',
      sourceUrl: 'https://example.com/article',
      width: 1600,
      height: 600,
    },
    wine
  );

  const stockWatermarked = scorePhotoCandidate(
    {
      title: 'Château Rauzan-Ségla 2016 bottle',
      imageUrl: 'https://www.shutterstock.com/image-photo/wine.jpg',
      sourceUrl: 'https://www.shutterstock.com/image-photo/wine',
      width: 800,
      height: 1200,
    },
    wine
  );

  const heicFile = scorePhotoCandidate(
    {
      title: 'Château Rauzan-Ségla 2016',
      imageUrl: 'https://cdn.example.com/IMG_001.heic',
      sourceUrl: 'https://cdn.example.com/wine',
      width: 1200,
      height: 1600,
    },
    wine
  );

  assert.ok(goodLabel > landscapeArticle);
  assert.ok(stockWatermarked < 0);
  assert.ok(heicFile < 0);

  const unrelatedBandol = scorePhotoCandidate(
    {
      title: 'Dernier Acte 2024 | Château Barouillet',
      imageUrl: 'https://cdn.shopify.com/s/files/dernier-acte-2024.jpg',
      sourceUrl: 'https://www.petitescaves.com/products/dernier-acte-2024',
      width: 600,
      height: 800,
    },
    { nom: 'Bandol Rosé', producteur: 'Château Tempier', millesime: 2024, appellation: 'Bandol', couleur: 'Rosé' }
  );
  assert.ok(unrelatedBandol < 0, `expected negative score for unrelated bottle, got ${unrelatedBandol}`);

  const exactCuvee = scorePhotoCandidate(
    {
      title: 'E. Guigal - Brune & Blonde - Rouge',
      imageUrl: 'https://cdn.shopify.com/s/files/guigal-brune-blonde.jpg',
      sourceUrl: 'https://www.lepetitballon.com/products/guigal-brune-blonde',
      width: 600,
      height: 800,
    },
    { nom: 'Côte-Rôtie Brune et Blonde', producteur: 'E. Guigal', millesime: 2019, appellation: 'Côte-Rôtie', couleur: 'Rouge' }
  );
  const wrongCuveeSameProducer = scorePhotoCandidate(
    {
      title: 'La Mouline E. Guigal Côte Rotie Vallée du Rhône 2019',
      imageUrl: 'https://cdn.shopify.com/s/files/guigal-mouline.png',
      sourceUrl: 'https://www.millesimes.com/products/la-mouline',
      width: 600,
      height: 1000,
    },
    { nom: 'Côte-Rôtie Brune et Blonde', producteur: 'E. Guigal', millesime: 2019, appellation: 'Côte-Rôtie', couleur: 'Rouge' }
  );
  assert.ok(exactCuvee > wrongCuveeSameProducer, `expected exact cuvée (${exactCuvee}) > wrong cuvée (${wrongCuveeSameProducer})`);
  assert.ok(wrongCuveeSameProducer < 0, `expected negative score for wrong cuvée, got ${wrongCuveeSameProducer}`);

  const wrongColorSameDomaine = scorePhotoCandidate(
    {
      title: 'Bandol Domaine Tempier blanc Bandol Provence 2024',
      imageUrl: 'https://cdn.shopify.com/s/files/tempier-blanc.png',
      sourceUrl: 'https://www.millesimes.com/products/tempier-blanc',
      width: 600,
      height: 1000,
    },
    { nom: 'Bandol Rosé', producteur: 'Château Tempier', millesime: 2024, appellation: 'Bandol', couleur: 'Rosé' }
  );
  assert.ok(wrongColorSameDomaine < 0, `expected negative score for wrong color, got ${wrongColorSameDomaine}`);

  const wrongCruSameGrape = scorePhotoCandidate(
    {
      title: 'Riesling Theo Weinbach Alsace 2023',
      imageUrl: 'https://cdn.shopify.com/s/files/weinbach-theo.png',
      sourceUrl: 'https://www.millesimes.com/products/weinbach-theo',
      width: 600,
      height: 1000,
    },
    { nom: 'Riesling Schlossberg', producteur: 'Domaine Weinbach', millesime: 2020, appellation: 'Alsace Grand Cru', couleur: 'Blanc' }
  );
  assert.ok(wrongCruSameGrape < 0, `expected negative score for wrong Grand Cru, got ${wrongCruSameGrape}`);

  const vieilleFermeMismatch = scorePhotoCandidate(
    {
      title: 'Vincent Girardin – Volnay « Vieilles Vignes » rouge 2020',
      imageUrl: 'https://lacrypteduvin.fr/cdn/shop/files/volnay.jpg',
      sourceUrl: 'https://lacrypteduvin.fr/products/volnay-vieilles-vignes',
      width: 600,
      height: 800,
    },
    { nom: 'La Vieille Ferme', producteur: '', millesime: 2022, appellation: '', couleur: 'Rouge' }
  );
  assert.ok(vieilleFermeMismatch < 0, `expected negative score for Vieilles Vignes mismatch, got ${vieilleFermeMismatch}`);
});

test('validateSafeExternalUrl blocks private, loopback, metadata, and non-HTTP schemes', async () => {
  await assert.rejects(() => validateSafeExternalUrl('file:///etc/passwd'));
  await assert.rejects(() => validateSafeExternalUrl('javascript:alert(1)'));
  await assert.rejects(() => validateSafeExternalUrl('http://localhost:3000/api/health'));
  await assert.rejects(() => validateSafeExternalUrl('http://127.0.0.1/secret'));
  await assert.rejects(() => validateSafeExternalUrl('http://169.254.169.254/latest/meta-data/'));
  await assert.rejects(() => validateSafeExternalUrl('http://192.168.1.10/photo.jpg'));
  await assert.rejects(() => validateSafeExternalUrl('http://10.0.0.5/photo.jpg'));
  await assert.rejects(() => validateSafeExternalUrl('http://[::1]/photo.jpg'));
});

test('cleanPlocSearchTerm and tokenizeForMatch normalize noisy PLOC entries', () => {
  assert.equal(
    cleanPlocSearchTerm('EARL Dom. de la Roche (75cl) - 2019 BIO'),
    'Domaine de la Roche'
  );
  assert.equal(
    cleanPlocSearchTerm('Ch. St-Emilion Grand Cru (Magnum)'),
    'Château Saint-Emilion Grand Cru'
  );
  assert.deepEqual(tokenizeForMatch('SCEA Vignobles Dupont (75cl)'), ['dupont']);
  assert.deepEqual(tokenizeForMatch('St-Joseph'), ['saint', 'joseph']);
});

test('buildCavisteQuery and buildBottlePhotoQuery always keep distinctive appellation and deduplicate producer overlap', () => {
  const martheMaranges = {
    nom: 'Marthe Henry',
    producteur: 'Marthe Henry',
    appellation: 'Maranges',
    couleur: 'Rouge',
  };
  assert.equal(buildCavisteQuery(martheMaranges), 'Marthe Henry Maranges');
  assert.equal(buildBottlePhotoQuery(martheMaranges), 'Marthe Henry Maranges bouteille vin');

  const bartschi = {
    nom: 'Domaine Bärtschi Bugey Cru Manicle Le Clos',
    producteur: 'Domaine Bartschi',
    appellation: 'Bugey',
    millesime: 2019,
  };
  const qBartschi = buildBottlePhotoQuery(bartschi);
  assert.equal(
    (qBartschi.match(/bartschi/gi) || []).length,
    1,
    `expected no duplicated producer name in query: ${qBartschi}`
  );
  assert.ok(qBartschi.includes('Bugey'));
  assert.ok(qBartschi.includes('Manicle'));
  assert.ok(qBartschi.includes('2019'));
});

test('scorePhotoCandidate enforces exact appellation when wine name equals producer and supports joined château names', () => {
  const martheMaranges = {
    nom: 'Marthe Henry',
    producteur: 'Marthe Henry',
    millesime: null,
    appellation: 'Maranges',
    couleur: 'Rouge',
  };
  const wrongPommard = scorePhotoCandidate(
    {
      title: 'Marthe Henry Pommard Les Vignots',
      imageUrl: 'https://www.caves-carriere.fr/12345-large_default/marthe-henry-pommard-les-vignots.jpg',
      sourceUrl: 'https://www.caves-carriere.fr/recherche?controller=search&s=Marthe+Henry',
      width: 450,
      height: 600,
    },
    martheMaranges
  );
  const wrongSantenay = scorePhotoCandidate(
    {
      title: 'Marthe Henry Santenay Le Biévaux',
      imageUrl: 'https://www.caves-carriere.fr/12346-large_default/marthe-henry-santenay-le-bievaux.jpg',
      sourceUrl: 'https://www.caves-carriere.fr/recherche?controller=search&s=Marthe+Henry',
      width: 450,
      height: 600,
    },
    martheMaranges
  );
  const exactMaranges = scorePhotoCandidate(
    {
      title: 'Maranges - Marthe Henry',
      imageUrl: 'https://biovino.fr/media/maranges-marthe-henry.jpg',
      sourceUrl: 'https://biovino.fr/vins/maranges-marthe-henry',
      width: 900,
      height: 1200,
    },
    martheMaranges
  );
  const exactMaranges2021 = scorePhotoCandidate(
    {
      title: 'Maranges AOC Rouge Marthe Henry 2021',
      imageUrl: 'https://www.vino.com/media/maranges-marthe-henry-2021.jpg',
      sourceUrl: 'https://www.vino.com/fr/maranges-marthe-henry-2021',
      width: 1000,
      height: 1272,
    },
    martheMaranges
  );
  assert.ok(wrongPommard < 0, `expected Pommard rejected for Maranges, got ${wrongPommard}`);
  assert.ok(wrongSantenay < 0, `expected Santenay rejected for Maranges, got ${wrongSantenay}`);
  assert.ok(exactMaranges > 100, `expected high score for exact Maranges, got ${exactMaranges}`);
  assert.ok(exactMaranges2021 > 100, `expected high score for exact Maranges 2021, got ${exactMaranges2021}`);

  const martheAligote = {
    nom: 'Marthe Henry',
    producteur: 'Marthe Henry',
    millesime: 2021,
    appellation: 'Bourgogne aligoté',
    couleur: 'Blanc',
  };
  const wrongPinot = scorePhotoCandidate(
    {
      title: 'Marthe Henry Bourgogne Pinot Noir 2021',
      imageUrl: 'https://www.caves-carriere.fr/223-large_default/marthe-henry-bourgogne-pinot-noir-2021.jpg',
      sourceUrl: 'https://www.caves-carriere.fr/bourgogne-pinot-noir',
      width: 450,
      height: 600,
    },
    martheAligote
  );
  const exactAligote = scorePhotoCandidate(
    {
      title: 'Marthe Henry Boillot Bourgogne Aligoté 2021',
      imageUrl: 'https://www.cotedorfinewines.com/images/marthe-henry-aligote-2021.jpg',
      sourceUrl: 'https://www.cotedorfinewines.com/fr/marthe-henry-aligote-2021',
      width: 600,
      height: 900,
    },
    martheAligote
  );
  assert.ok(wrongPinot < 0, `expected Pinot Noir rejected for Bourgogne aligoté, got ${wrongPinot}`);
  assert.ok(exactAligote > 100, `expected high score for exact Aligoté 2021, got ${exactAligote}`);

  const adAugusta = {
    nom: 'Ad augusta',
    producteur: 'Ad augusta',
    millesime: 2015,
    appellation: 'Saint-Émilion Grand Cru',
    couleur: 'Rouge',
  };
  const wrongSancha = scorePhotoCandidate(
    {
      title: 'Juan Carlos Sancha Ad Libitum 2020',
      imageUrl: 'https://example.com/sancha.jpg',
      sourceUrl: 'https://example.com/juan-carlos-sancha-ad-libitum',
      width: 600,
      height: 900,
    },
    adAugusta
  );
  const wrongInfernum = scorePhotoCandidate(
    {
      title: 'Ad Infernum Saint-Émilion Grand Cru 2015',
      imageUrl: 'https://example.com/ad-infernum.jpg',
      sourceUrl: 'https://example.com/ad-infernum',
      width: 600,
      height: 900,
    },
    adAugusta
  );
  const exactAdAugusta = scorePhotoCandidate(
    {
      title: 'Château Adaugusta Saint-Emilion Grand Cru 2015',
      imageUrl: 'https://chateauadaugusta.com/media/bouteille-2015.jpg',
      sourceUrl: 'https://chateauadaugusta.com/vins/saint-emilion-grand-cru-2015',
      width: 700,
      height: 1100,
    },
    adAugusta
  );
  assert.ok(wrongSancha < 0, `expected Sancha rejected for Ad augusta, got ${wrongSancha}`);
  assert.ok(wrongInfernum < 0, `expected Ad Infernum rejected for Ad augusta, got ${wrongInfernum}`);
  assert.ok(exactAdAugusta > 100, `expected high score for Château Adaugusta, got ${exactAdAugusta}`);
});

test('scorePhotoCandidate prevents sibling château, wrong family first name, wrong cuvée, and beer mismatches while supporting typos and independent estates', () => {
  // Trailing export count stripped
  assert.equal(cleanPlocSearchTerm("Château d'Yquem Sauternes 10"), "Château d'Yquem Sauternes");

  // Sibling château rejected for Grand Vin
  const hautBrion = { nom: 'Château Haut-Brion', producteur: 'Château Haut-Brion', millesime: 1983, appellation: 'Graves', couleur: 'Rouge' };
  assert.ok(
    scorePhotoCandidate({ title: 'Château La Mission Haut-Brion 1985', imageUrl: 'https://www.chateaunet.com/mission.png', sourceUrl: 'https://www.chateaunet.com/mission', width: 240, height: 388 }, hautBrion) < 0
  );
  assert.ok(
    scorePhotoCandidate({ title: 'Château Haut-Brion 1976', imageUrl: 'https://www.chateaunet.com/hb.png', sourceUrl: 'https://www.chateaunet.com/chateau-haut-brion-1976-graves', width: 240, height: 388 }, hautBrion) > 100
  );

  // Compound château name preserved
  const yonFigeac = { nom: 'Château Yon-Figeac', producteur: 'S.A. Château Yon-Figeac', millesime: 2013, appellation: 'Saint-Émilion Grand Cru', couleur: 'Rouge' };
  assert.ok(
    scorePhotoCandidate({ title: 'Château Figeac 2000', imageUrl: 'https://www.chateaunet.com/figeac.png', sourceUrl: 'https://www.chateaunet.com/figeac', width: 240, height: 388 }, yonFigeac) < 0
  );

  // Conflicting Burgundy family first names rejected
  const vincentBouz = { nom: 'Domaine Vincent Bouzereau Pommard', producteur: 'Domaine Vincent Bouzereau', millesime: 2018, appellation: 'Pommard', couleur: 'Rouge' };
  assert.ok(
    scorePhotoCandidate({ title: '2018 Jean-Marie Bouzereau Pommard', imageUrl: 'https://cdn.ct-static.com/labels/a.jpg', sourceUrl: 'https://www.cellartracker.com/wine', width: 400, height: 600 }, vincentBouz) < 0
  );
  assert.ok(
    scorePhotoCandidate({ title: 'Pommard Vincent Bouzereau vin rouge', imageUrl: 'https://www.bienmanger.com/pommard.jpg', sourceUrl: 'https://www.bienmanger.com/pommard', width: 400, height: 600 }, vincentBouz) > 100
  );

  // Cuvée mismatch rejected
  const leMeal = { nom: 'M. Chapoutier Ermitage Le Méal', producteur: 'M. Chapoutier', millesime: 2008, appellation: 'Hermitage', couleur: 'Rouge' };
  assert.ok(
    scorePhotoCandidate({ title: 'Ermitage Le Pavillon 1998 - Chapoutier', imageUrl: 'https://www.comptoirdesmillesimes.com/pav.jpg', sourceUrl: 'https://www.comptoirdesmillesimes.com/pav', width: 450, height: 600 }, leMeal) < 0
  );

  const petiteChapelle = { nom: 'Paul Jaboulet Aîné Hermitage La Petite Chapelle', producteur: 'Domaines Paul Jaboulet Aîné', millesime: 2012, appellation: 'Hermitage', couleur: 'Rouge' };
  assert.ok(
    scorePhotoCandidate({ title: 'Hermitage La Chapelle - JABOULET PAUL', imageUrl: 'https://www.caves-carriere.fr/chap.jpg', sourceUrl: 'https://www.caves-carriere.fr/chap', width: 450, height: 600 }, petiteChapelle) < 0
  );

  // Beer rejected for Saint-Joseph
  const granitesBlonds = { nom: 'Domaine des Granites Blonds Saint-Joseph', producteur: 'Domaine des granites blonds', millesime: 2016, appellation: 'Saint-Joseph', couleur: 'Rouge' };
  assert.ok(
    scorePhotoCandidate({ title: 'Bière Blonde Saint Joseph 75cl', imageUrl: 'https://caviste-lehavre.fr/biere.jpg', sourceUrl: 'https://caviste-lehavre.fr/biere', width: 400, height: 600 }, granitesBlonds) < 0
  );

  // Independent estate name accepted even without parent owner name
  const mazerat = { nom: 'Château Mazerat', producteur: 'Château Angélus', millesime: 2006, appellation: 'Saint-Émilion Grand Cru', couleur: 'Rouge' };
  assert.ok(
    scorePhotoCandidate({ title: 'Château Mazerat 2006 - Vin rouge de Saint Emilion', imageUrl: 'https://www.vin-malin.fr/628-large_default/chateau-mazerat-2006.jpg', sourceUrl: 'https://www.vin-malin.fr/mazerat', width: 450, height: 600 }, mazerat) > 100
  );

  // Minor PLOC typo tolerance (riveirolles <-> reveirolles)
  const riveirolles = { nom: 'Domaine de riveirolles', producteur: 'Nicolas père et fils', millesime: 2016, appellation: 'Châteauneuf-du-Pape', couleur: 'Rouge' };
  assert.ok(
    scorePhotoCandidate({ title: '2016 Domaine de Reveirolles Châteauneuf-du-Pape', imageUrl: 'https://cdn.ct-static.com/labels/r.jpg', sourceUrl: 'https://www.cellartracker.com/wine', width: 400, height: 600 }, riveirolles) > 100
  );

  // Cuvée Syrah (foreign wine) scores above auto-fetch threshold
  const lapalus = { nom: 'Cuvée Syrah', producteur: 'Domaine Lapalus', millesime: 2017, appellation: 'Bendigo', couleur: 'Rouge' };
  assert.ok(
    scorePhotoCandidate({ title: 'Bertrand Bespoke - Maison Lapalus Syrah | Vivino English', imageUrl: 'https://images.vivino.com/thumbs/abc.png', sourceUrl: 'https://www.vivino.com/en/bertrand-bespoke-maison-lapalus-syrah', width: 300, height: 600 }, lapalus) >= 62
  );

  // Appellation lieu-dit preference (Santenay Charmes > Santenay Champs Claude)
  const muzard = { nom: 'Lucien Muzard & Fils', producteur: 'Lucien Muzard & Fils', millesime: 2020, appellation: 'Santenay Charmes', couleur: 'Blanc' };
  const wrongLieuDit = scorePhotoCandidate({ title: 'Santenay Champs Claude Vieilles Vignes 2020 Lucien Muzard', imageUrl: 'https://www.caves-carriere.fr/1.jpg', sourceUrl: 'https://www.caves-carriere.fr/1', width: 450, height: 600 }, muzard);
  const exactCharmes = scorePhotoCandidate({ title: '2020 Lucien Muzard Santenay Charmes', imageUrl: 'https://cdn.ct-static.com/labels/2.jpg', sourceUrl: 'https://www.cellartracker.com/2', width: 450, height: 600 }, muzard);
  assert.ok(exactCharmes > wrongLieuDit, `expected Santenay Charmes (${exactCharmes}) > Champs Claude (${wrongLieuDit})`);
});
