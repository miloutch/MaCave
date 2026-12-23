import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildIdealwineDomainSlugs,
  computeRobustPriceSummary,
  detectFormatBucket,
  extractCompactWineQuery,
  extractShopifySingleBottlePrice,
  extractStructuredPriceFromHtml,
  hasIncompatibleFormatInUrl,
  isCandidateMatchingWine,
  mapIdealwineBottleSize,
  parseIdealwineNextDataOffers,
  parseNumericEuroPrice,
  selectClosestVintageOffers,
} from './winePriceFinder.ts';

test('detectFormatBucket classifies standard, half, magnum, and jeroboam formats', () => {
  assert.equal(detectFormatBucket('Bouteille'), 'standard');
  assert.equal(detectFormatBucket('75 cl'), 'standard');
  assert.equal(detectFormatBucket(''), 'standard');
  assert.equal(detectFormatBucket('Demi 37,5 cl'), 'half');
  assert.equal(detectFormatBucket('375 ml'), 'half');
  assert.equal(detectFormatBucket('Magnum 150 cl'), 'magnum');
  assert.equal(detectFormatBucket('1,5 L'), 'magnum');
  assert.equal(detectFormatBucket('Double Magnum'), 'jeroboam');
  assert.equal(detectFormatBucket('Jéroboam 300 cl'), 'jeroboam');
});

test('parseNumericEuroPrice handles French formats and rejects non-EUR currencies', () => {
  assert.equal(parseNumericEuroPrice('44'), 44);
  assert.equal(parseNumericEuroPrice('44,50 €'), 44.5);
  assert.equal(parseNumericEuroPrice('1 250,50 EUR'), 1250.5);
  assert.equal(parseNumericEuroPrice('1,250.50'), 1250.5);
  assert.equal(parseNumericEuroPrice(51), 51);
  assert.equal(parseNumericEuroPrice('$45.00'), null);
  assert.equal(parseNumericEuroPrice('45 USD'), null);
  assert.equal(parseNumericEuroPrice('£39.00'), null);
  assert.equal(parseNumericEuroPrice('1,50 €'), null);
});

test('hasIncompatibleFormatInUrl guards against chateaunet-style format suffixes without rejecting IDs or vintages', () => {
  assert.equal(
    hasIncompatibleFormatInUrl(
      'standard',
      'https://www.chateaunet.com/chateau-chasse-spleen-1112146-chateau-chasse-spleen-moulis-rouge-2015-300'
    ),
    true
  );
  assert.equal(
    hasIncompatibleFormatInUrl(
      'standard',
      'https://www.chateaunet.com/chateau-chasse-spleen-1113085-chateau-chasse-spleen-moulis-rouge-2015-600'
    ),
    true
  );
  assert.equal(
    hasIncompatibleFormatInUrl(
      'standard',
      'https://www.chateaunet.com/chateau-chasse-spleen-1147023-chateau-chasse-spleen-moulis-rouge-2022-150'
    ),
    true
  );
  assert.equal(
    hasIncompatibleFormatInUrl(
      'standard',
      'https://www.chateaunet.com/chateau-chasse-spleen-1112143-chateau-chasse-spleen-moulis-rouge-2015-075'
    ),
    false
  );
  assert.equal(
    hasIncompatibleFormatInUrl(
      'magnum',
      'https://www.chateaunet.com/chateau-chasse-spleen-1147023-chateau-chasse-spleen-moulis-rouge-2022-150'
    ),
    false
  );
  assert.equal(
    hasIncompatibleFormatInUrl(
      'magnum',
      'https://www.chateaunet.com/chateau-chasse-spleen-1112143-chateau-chasse-spleen-moulis-rouge-2015-075'
    ),
    true
  );
  assert.equal(
    hasIncompatibleFormatInUrl(
      'standard',
      'https://www.example.fr/vins/chateau-chasse-spleen-2015-caisse-de-12.html'
    ),
    true
  );
});

test('isCandidateMatchingWine rejects cases, wrong format/vintage/color, secondary cuvées, and mismatched dotted cuvée codes', () => {
  const chasse = { idVin: '1', nom: 'Château Chasse-Spleen', millesime: 2015, couleur: 'Rouge' };
  assert.equal(
    isCandidateMatchingWine(
      chasse,
      'Château Chasse-Spleen 2015 - 1 Bouteille (75cL)',
      'https://www.millesima.fr/chateau-chasse-spleen-2015.html'
    ).matches,
    true
  );
  assert.equal(
    isCandidateMatchingWine(
      chasse,
      'Château Chasse-Spleen 2015 Caisse de 12 bouteilles',
      'https://www.jean-merlaut.com/chasse-spleen-2015'
    ).matches,
    false
  );
  assert.equal(
    isCandidateMatchingWine(
      chasse,
      'Château Chasse-Spleen 2015 Magnum',
      'https://www.millesima.fr/chateau-chasse-spleen-2015-magnum.html'
    ).matches,
    false
  );
  assert.equal(
    isCandidateMatchingWine(
      chasse,
      'Château Chasse-Spleen 2016',
      'https://www.millesima.fr/chateau-chasse-spleen-2016.html'
    ).matches,
    false
  );
  assert.equal(
    isCandidateMatchingWine(
      chasse,
      'Château Chasse-Spleen Blanc 2015',
      'https://www.millesima.fr/chateau-chasse-spleen-blanc-2015.html'
    ).matches,
    false
  );
  assert.equal(
    isCandidateMatchingWine(
      { idVin: '2', nom: 'Château La Fleur de Boüard', millesime: 2015, couleur: 'Rouge' },
      'LE PLUS DE LA FLEUR DE BOUARD Lalande de Pomerol Bordeaux rouge 2015',
      'https://www.millesimes.com/products/le-plus-de-la-fleur-de-bouard-2015'
    ).matches,
    false
  );
  assert.equal(
    isCandidateMatchingWine(
      { idVin: '2b', nom: 'Château La Fleur de Boüard', millesime: 2012, couleur: 'Rouge' },
      'LA FLEUR DE BOÜARD LE PLUS Lalande-de-Pomerol Bordeaux rouge 2012',
      'https://www.millesimes.com/products/la-fleur-de-bouard-le-plus-2012'
    ).matches,
    false
  );
  assert.equal(
    isCandidateMatchingWine(
      { idVin: '3', nom: 'Bénédicte & Stéphane Tissot Arbois D.D.', millesime: 2022, couleur: 'Rouge' },
      'Arbois La Tour de Curon - Le Clos 2022 - Benedicte et Stephane Tissot',
      'https://www.comptoirdesmillesimes.com/stephane-et-benedicte-tissot/arbois-la-tour-de-curon-le-clos-2022.html'
    ).matches,
    false
  );
  assert.equal(
    isCandidateMatchingWine(
      { idVin: '4', nom: 'Cuvée Syrah', producteur: 'Domaine Jamet', millesime: 2017, couleur: 'Rouge' },
      'Côte-Rôtie Cuvée Syrah 2017 Domaine Guigal',
      'https://www.example.fr/cote-rotie-syrah-2017.html'
    ).matches,
    false
  );
});

test('isCandidateMatchingWine enforces cuvée, sugar level, luxury cuvées, numbered cuvées, and hyphenated second wines', () => {
  // Luxury cuvée rejections
  assert.equal(
    isCandidateMatchingWine(
      { idVin: '10', nom: 'Château de Beaucastel Châteauneuf-du-Pape', millesime: 2017, couleur: 'Rouge' },
      'Château de Beaucastel Hommage à Jacques Perrin 2017',
      'https://www.cavissima.com/products/beaucastel-hommage-2017'
    ).matches,
    false
  );
  assert.equal(
    isCandidateMatchingWine(
      { idVin: '11', nom: 'Domaine du Clos des Fées Le Clos des Fées', millesime: 2019, couleur: 'Rouge' },
      'Côtes du Roussillon Villages La Petite Sibérie Clos des Fées 2019',
      'https://www.idealwine.com/fr/acheter-du-vin/domaine-clos-des-fees/millesime-2019'
    ).matches,
    false
  );

  // Separate cuvée token enforcement (producer+appellation cannot mask missing cuvée)
  assert.equal(
    isCandidateMatchingWine(
      {
        idVin: '12',
        nom: 'Domaine de la Taille aux Loups Montlouis-sur-Loire Clos de Mosny',
        producteur: 'Domaine de la Taille aux Loups',
        appellation: 'Montlouis-sur-Loire',
        millesime: 2023,
        couleur: 'Blanc',
      },
      'Montlouis-sur-Loire Clos Michet La Taille aux Loups 2023',
      'https://www.idealwine.com/fr/acheter-du-vin/domaine-la-taille-aux-loups/millesime-2023'
    ).matches,
    false
  );
  assert.equal(
    isCandidateMatchingWine(
      {
        idVin: '13',
        nom: 'Domaine Léon Barral Faugères Jadis',
        producteur: 'Domaine Léon Barral',
        appellation: 'Faugères',
        millesime: 2019,
        couleur: 'Rouge',
      },
      'Faugères Valinière Domaine Léon Barral 2019',
      'https://www.idealwine.com/fr/acheter-du-vin/domaine-leon-barral/millesime-2019'
    ).matches,
    false
  );

  // Producer-only non-Château requires appellation match, while Château keeps matching
  assert.equal(
    isCandidateMatchingWine(
      { idVin: '14', nom: 'Marthe Henry', producteur: 'Marthe Henry', appellation: 'Maranges', couleur: 'Rouge' },
      'Fleurie Marthe Henry 2021',
      'https://www.idealwine.com/fr/acheter-du-vin/domaine-marthe-henry/millesime-2021'
    ).matches,
    false
  );
  assert.equal(
    isCandidateMatchingWine(
      { idVin: '15', nom: 'Château Lagrange', producteur: 'Château Lagrange', appellation: 'Saint-Julien', millesime: 2011, couleur: 'Rouge' },
      'Château Lagrange 3ème Grand Cru Classé 2011',
      'https://www.idealwine.com/fr/acheter-du-vin/domaine-chateau-lagrange/millesime-2011'
    ).matches,
    true
  );

  // Hyphenated second-wine vs grand vin
  assert.equal(
    isCandidateMatchingWine(
      { idVin: '16', nom: 'Lacoste-Borie', producteur: 'Château Grand-Puy-Lacoste', millesime: 2020, couleur: 'Rouge' },
      'Château Grand Puy Lacoste 5ème Grand Cru Classé Xavier Borie 2020',
      'https://www.idealwine.com/fr/acheter-du-vin/domaine-chateau-grand-puy-lacoste/millesime-2020'
    ).matches,
    false
  );

  // Numbered cuvée & sugar-level guards
  assert.equal(
    isCandidateMatchingWine(
      { idVin: '17', nom: "Tyrrell's Hunter Valley Vat 1 Semillon", producteur: "Tyrrell's", millesime: 2019, couleur: 'Blanc' },
      "Hunter Valley Tyrrell's Wines Vat 47 Chardonnay 2019",
      'https://www.idealwine.com/fr/acheter-du-vin/recherche-tyrrell'
    ).matches,
    false
  );
  assert.equal(
    isCandidateMatchingWine(
      { idVin: '18', nom: 'Domaine du Clos Naudin Vouvray Sec', millesime: 2020, couleur: 'Blanc' },
      'Vouvray Demi-Sec Clos Naudin 2020',
      'https://www.idealwine.com/fr/acheter-du-vin/domaine-clos-naudin/millesime-2020'
    ).matches,
    false
  );
});

test('extractCompactWineQuery strips verbose hyphenated appellations and "by producer" tails cleanly', () => {
  assert.equal(
    extractCompactWineQuery({
      idVin: '1',
      nom: 'Stéphane Ogier Côtes du Rhône Le Temps est Venu',
      appellation: 'Côtes-du-Rhône',
    }),
    'Stéphane Ogier Le Temps est Venu'
  );
  assert.equal(
    extractCompactWineQuery({
      idVin: '2',
      nom: 'Domaine de la Taille aux Loups Montlouis-sur-Loire Clos de Mosny',
      appellation: 'Montlouis-sur-Loire',
    }),
    'Taille aux Loups Clos de Mosny'
  );
  assert.equal(
    extractCompactWineQuery({
      idVin: '3',
      nom: 'Jeff Carrel Vin de France Morillon Blanc by Jeff Carrel',
      producteur: 'Jeff Carrel',
    }),
    'Jeff Carrel Morillon'
  );
});

test('mapIdealwineBottleSize & buildIdealwineDomainSlugs generate accurate iDealwine lookups', () => {
  assert.equal(mapIdealwineBottleSize('BOUTEILLE'), 'standard');
  assert.equal(mapIdealwineBottleSize('MAGNUM'), 'magnum');
  assert.equal(mapIdealwineBottleSize('CLAVELIN'), 'half');
  assert.equal(mapIdealwineBottleSize('DOUBLE_MAGNUM'), 'jeroboam');
  assert.equal(mapIdealwineBottleSize('IMPERIALE'), 'other');

  const tailleSlugs = buildIdealwineDomainSlugs({
    idVin: '1',
    nom: 'Domaine de la Taille aux Loups Montlouis-sur-Loire Clos de Mosny',
    producteur: 'Domaine de la Taille aux Loups',
  });
  assert.ok(tailleSlugs.includes('la-taille-aux-loups'));

  const jacobinsSlugs = buildIdealwineDomainSlugs({
    idVin: '2',
    nom: 'Clos des Jacobins',
    producteur: 'Clos des jacobins',
  });
  assert.ok(jacobinsSlugs.includes('chateau-clos-des-jacobins'));
});

test('parseIdealwineNextDataOffers handles DEMI_DRY_WHITE, single-bottle FR cents, format filtering, and closest-vintage partition', () => {
  const nextData = {
    props: {
      pageProps: {
        serverState: {
          initialResults: {
            prod_lots: {
              results: [
                {
                  hits: [
                    {
                      name: 'Vouvray Demi-Sec Clos Naudin - Vincent Foreau',
                      domainName: 'Clos Naudin',
                      bottleSize: 'BOUTEILLE',
                      color: 'DEMI_DRY_WHITE',
                      vintage: 2016,
                      unitPriceByCountry: { FR: 2500 },
                    },
                    {
                      name: 'Vouvray Demi-Sec Clos Naudin - Vincent Foreau',
                      domainName: 'Clos Naudin',
                      bottleSize: 'MAGNUM',
                      color: 'DEMI_DRY_WHITE',
                      vintage: 2016,
                      unitPriceByCountry: { FR: 6000 },
                    },
                    {
                      name: 'Vouvray Demi-Sec Clos Naudin - Vincent Foreau',
                      domainName: 'Clos Naudin',
                      bottleSize: 'BOUTEILLE',
                      color: 'DEMI_DRY_WHITE',
                      vintage: 2018,
                      unitPriceByCountry: { FR: 2900 },
                    },
                  ],
                },
              ],
            },
          },
        },
      },
    },
  };
  const html = `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script></body></html>`;
  const parsed = parseIdealwineNextDataOffers(
    html,
    {
      idVin: '1',
      nom: 'Domaine du Clos Naudin Vouvray Demi-Sec',
      producteur: 'Domaine du Clos Naudin',
      millesime: 2016,
      couleur: 'Liquoreux',
      formatBouteille: 'Bouteille',
    },
    'https://www.idealwine.com/fr/acheter-du-vin/domaine-clos-naudin'
  );
  assert.equal(parsed.exact.length, 1);
  assert.equal(parsed.exact[0].priceEur, 25);
  assert.equal(
    parsed.exact[0].url,
    'https://www.idealwine.com/fr/acheter-du-vin/domaine-clos-naudin/millesime-2016'
  );
  assert.equal(parsed.closest.length, 1);
  assert.equal(parsed.closest[0].vintage, 2018);
  assert.equal(parsed.closest[0].priceEur, 29);
});

test('extractShopifySingleBottlePrice normalizes packs of N bottles and excludes wrong formats', () => {
  assert.equal(
    extractShopifySingleBottlePrice([{ title: '75cl par 6', price: 14700 }], 'standard'),
    24.5
  );
  assert.equal(
    extractShopifySingleBottlePrice(
      [
        { title: 'Default Title', price: 3200 },
        { title: '6 x 75cl', price: 18600 },
      ],
      'standard'
    ),
    32
  );
  assert.equal(
    extractShopifySingleBottlePrice([{ title: 'Magnum 150cl', price: 9500 }], 'standard'),
    null
  );
});

test('extractStructuredPriceFromHtml selects single-bottle ProductGroup variant and rejects cases or non-EUR offers', () => {
  const millesimaHtml = `
    <html><head><title>Château Chasse-Spleen 2015</title>
    <script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'ProductGroup',
      name: 'Château Chasse-Spleen 2015',
      hasVariant: [
        {
          '@type': 'Product',
          name: 'Château Chasse-Spleen 2015 - Caisse de 6',
          sku: '1170/15/CC/6',
          offers: { '@type': 'Offer', price: 300, priceCurrency: 'EUR' },
        },
        {
          '@type': 'Product',
          name: 'Château Chasse-Spleen 2015 - Magnum (150cL)',
          sku: '1170/15/MAG/1',
          offers: { '@type': 'Offer', price: 112, priceCurrency: 'EUR' },
        },
        {
          '@type': 'Product',
          name: 'Château Chasse-Spleen 2015 - 1 Bouteille (75cL)',
          sku: '1170/15/CU/CC/1',
          offers: { '@type': 'Offer', price: 51, priceCurrency: 'EUR', availability: 'https://schema.org/InStock' },
        },
      ],
    })}</script></head><body><h1>Château Chasse-Spleen 2015</h1></body></html>
  `;
  const stdHit = extractStructuredPriceFromHtml(
    millesimaHtml,
    'standard',
    'https://www.millesima.fr/chateau-chasse-spleen-2015.html'
  );
  assert.equal(stdHit?.priceEur, 51);
  const magHit = extractStructuredPriceFromHtml(
    millesimaHtml,
    'magnum',
    'https://www.millesima.fr/chateau-chasse-spleen-2015.html'
  );
  assert.equal(magHit?.priceEur, 112);

  // Rejects case page even if JSON-LD name omits "Caisse de 12"
  const caseHtml = `
    <html><head>
    <meta property="og:title" content="Château Chasse-Spleen 2015 - Caisse de 12 bouteilles" />
    <script type="application/ld+json">${JSON.stringify({
      '@type': 'Product',
      name: 'Château CHASSE SPLEEN 2015',
      offers: { '@type': 'Offer', price: 624, priceCurrency: 'EUR' },
    })}</script></head><body><h1>Château Chasse-Spleen 2015 - Caisse de 12 bouteilles</h1></body></html>
  `;
  assert.equal(extractStructuredPriceFromHtml(caseHtml, 'standard'), null);

  // Rejects non-EUR JSON-LD
  const usdHtml = `
    <html><head><script type="application/ld+json">${JSON.stringify({
      '@type': 'Product',
      name: 'Château Chasse-Spleen 2015',
      offers: { '@type': 'Offer', price: 55, priceCurrency: 'USD' },
    })}</script></head></html>
  `;
  assert.equal(extractStructuredPriceFromHtml(usdHtml, 'standard'), null);

  // Extracts OpenGraph EUR meta tag
  const ogHtml = `
    <html><head>
      <meta property="product:price:amount" content="44" />
      <meta property="product:price:currency" content="EUR" />
    </head><body><h1>Chateau Chasse Spleen 2015</h1></body></html>
  `;
  assert.equal(extractStructuredPriceFromHtml(ogHtml, 'standard')?.priceEur, 44);
});

test('computeRobustPriceSummary trims extreme outliers including 2-offer pack divergence', () => {
  const summary = computeRobustPriceSummary([
    { domain: 'a.fr', title: 'Wine', url: 'https://a.fr/1', priceEur: 44 },
    { domain: 'b.fr', title: 'Wine', url: 'https://b.fr/2', priceEur: 49 },
    { domain: 'c.fr', title: 'Wine', url: 'https://c.fr/3', priceEur: 51 },
    { domain: 'd.fr', title: 'Wine', url: 'https://d.fr/4', priceEur: 624 },
  ]);
  assert.ok(summary);
  assert.equal(summary.priceEur, 49);
  assert.equal(summary.lowEur, 44);
  assert.equal(summary.highEur, 51);
  assert.equal(summary.filtered.length, 3);

  const divergentTwo = computeRobustPriceSummary([
    { domain: 'comptoirdesmillesimes.com', title: 'Wine', url: 'https://a.fr/1', priceEur: 29 },
    { domain: 'millesimes.com', title: 'Wine', url: 'https://b.fr/2', priceEur: 147 },
  ]);
  assert.ok(divergentTwo);
  assert.equal(divergentTwo.priceEur, 29);
  assert.equal(divergentTwo.filtered.length, 1);
});

test('selectClosestVintageOffers enforces ±8 year cap, nearest distance, and iDealwine tie-break', () => {
  const chosen = selectClosestVintageOffers(2019, [
    { domain: 'idealwine.com', title: 'Too Old', url: 'https://i.fr/1988', priceEur: 15, vintage: 1988 },
    { domain: 'caviste.fr', title: '2020 Retail', url: 'https://c.fr/2020', priceEur: 42, vintage: 2020 },
    { domain: 'idealwine.com', title: '2020 iDw', url: 'https://i.fr/2020', priceEur: 39, vintage: 2020 },
    { domain: 'idealwine.com', title: '2016 iDw', url: 'https://i.fr/2016', priceEur: 35, vintage: 2016 },
  ]);
  assert.ok(chosen);
  assert.equal(chosen.vintage, 2020);
  assert.equal(chosen.offers.length, 2);

  assert.equal(
    selectClosestVintageOffers(2013, [
      { domain: 'idealwine.com', title: '1988', url: 'https://i.fr/1988', priceEur: 15, vintage: 1988 },
    ]),
    null
  );
});
