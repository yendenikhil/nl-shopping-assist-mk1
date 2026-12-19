import { describe, expect, it } from 'vitest';
import type { SourceListing } from '../../../src/price-sources/price-source.ts';
import { CheckjebonPriceSource } from '../../../src/price-sources/checkjebon/checkjebon-price-source.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { readRecording } from '../../support/recordings.ts';
import { createTestApp } from '../../support/test-app.ts';

interface ProductGroup {
  productId: number | null;
  name: string;
  listings: Array<{ store: { code: string }; name: string; productId: number | null }>;
}

/** Imports the Listings, searches, and returns the search's Product groups. */
async function productsFor(listings: SourceListing[], query: string) {
  const api = createTestApp({ listings });
  await api.post('/api/catalogue/import');
  const res = await api.get(`/api/search?q=${encodeURIComponent(query)}`);
  expect(res.status).toBe(200);
  return res.body.products as ProductGroup[];
}

/** The Stores of each Product group, so a test reads as "these Stores sell one Product". */
const storesPerProduct = (groups: ProductGroup[]) =>
  groups.map((g) => g.listings.map((l) => l.store.code).sort());

describe('Matching the same Product across Stores', () => {
  it('links a Product whose name differs only in word order and size spelling', async () => {
    const groups = await productsFor(
      [
        aListing({ store: 'ah', name: 'Campina Roomboter gezouten 250g', sizeText: '250 g' }),
        aListing({ store: 'jumbo', name: 'Campina gezouten roomboter 250 gram' }),
      ],
      'campina roomboter',
    );

    expect(storesPerProduct(groups)).toEqual([['ah', 'jumbo']]);
  });

  it('links a Product at three Stores', async () => {
    const groups = await productsFor(
      [
        aListing({ store: 'ah', name: 'Coca-Cola Zero', sizeText: '1,5 l' }),
        aListing({ store: 'jumbo', name: 'Coca-Cola Zero Sugar 1.5 L', sizeText: '1.5 L' }),
        aListing({ store: 'dirk', name: 'Coca-Cola Zero', sizeText: '1,5 liter' }),
      ],
      'coca cola',
    );

    expect(storesPerProduct(groups)).toEqual([['ah', 'dirk', 'jumbo']]);
  });

  it('never auto-links bio with non-bio', async () => {
    const groups = await productsFor(
      [
        aListing({ store: 'ah', name: 'Campina Halfvolle melk', sizeText: '1 l' }),
        aListing({ store: 'jumbo', name: 'Campina Biologische Halfvolle Melk 1L', sizeText: '1 L' }),
      ],
      'campina melk',
    );

    expect(storesPerProduct(groups)).toEqual([['ah'], ['jumbo']]);
  });

  it('never auto-links different Pack sizes', async () => {
    const groups = await productsFor(
      [
        aListing({ store: 'jumbo', name: 'Calvé Pindakaas 350 g', sizeText: '350 g' }),
        aListing({ store: 'dirk', name: 'Calvé Pindakaas', sizeText: '650 g' }),
      ],
      'calve pindakaas',
    );

    expect(storesPerProduct(groups)).toEqual([['dirk'], ['jumbo']]);
  });

  it('never auto-links Listings whose Pack size is unknown', async () => {
    const groups = await productsFor(
      [
        aListing({ store: 'ah', name: 'Campina Halfvolle melk', sizeText: '1 l' }),
        aListing({ store: 'vomar', name: 'Campina halfvolle melk', sizeText: '' }),
      ],
      'campina melk',
    );

    expect(storesPerProduct(groups)).toEqual([['ah'], ['vomar']]);
  });

  it.each([
    ['gezouten', 'ongezouten'],
    ['halfvolle', 'volle'],
    ['1,5% vet', '3,5% vet'],
    ['light', ''],
    ['lactosevrij', ''],
  ])('never auto-links "%s" with "%s"', async (one, other) => {
    const groups = await productsFor(
      [
        aListing({ store: 'ah', name: `Campina ${one} yoghurt`.replace(/\s+/g, ' '), sizeText: '500 g' }),
        aListing({ store: 'jumbo', name: `Campina ${other} yoghurt`.replace(/\s+/g, ' '), sizeText: '500 g' }),
      ],
      'campina yoghurt',
    );

    expect(groups).toHaveLength(2);
  });

  it('reads receipt-style abbreviations', async () => {
    const groups = await productsFor(
      [
        aListing({ store: 'ah', name: 'Campina Halfvolle melk', sizeText: '1 l' }),
        aListing({ store: 'vomar', name: 'Campina halfv. melk', sizeText: '1 L' }),
      ],
      'campina melk',
    );

    expect(storesPerProduct(groups)).toEqual([['ah', 'vomar']]);
  });

  it('does not link a name that differs in more than word order', async () => {
    const groups = await productsFor(
      [
        aListing({ store: 'ah', name: 'Coca-Cola Zero', sizeText: '1,5 l' }),
        aListing({ store: 'jumbo', name: 'Coca-Cola Zero Cherry', sizeText: '1.5 L' }),
      ],
      'coca cola',
    );

    expect(groups).toHaveLength(2);
  });

  it.each([
    ['Optimel Griekse Yoghurt Vanille', 'Optimel Griekse Yoghurt Vanille Stevia'],
    ['Hero Fruitig Fruit Aardbei Jam', 'Hero Fruitig Fruit Aardbei Jam Framboos'],
  ])('does not auto-link a name with an extra distinguishing word: %s / %s', async (ahName, jumboName) => {
    const api = createTestApp({
      listings: [
        aListing({ store: 'ah', name: ahName, sizeText: '450 g' }),
        aListing({ store: 'jumbo', name: jumboName, sizeText: '450 g' }),
      ],
    });
    await api.post('/api/catalogue/import');

    const groups = (await api.get(`/api/search?q=${ahName.split(" ")[0]}`)).body.products as ProductGroup[];
    expect(storesPerProduct(groups)).toEqual([['ah'], ['jumbo']]);

    // It goes to the review queue, saying that the names differ.
    const { matches } = (await api.get('/api/matches/review')).body;
    expect(matches).toEqual([
      expect.objectContaining({ differences: [expect.objectContaining({ kind: 'words' })] }),
    ]);
  });

  it('still auto-links names that differ only by filler, size or a truncated last word', async () => {
    const groups = await productsFor(
      [
        aListing({ store: 'ah', name: 'Campina Langlekker Halfvolle Melk', sizeText: '1 l' }),
        aListing({ store: 'vomar', name: 'Campina halfv. melk fles langl.', sizeText: '1 l' }),
      ],
      'campina',
    );

    expect(storesPerProduct(groups)).toEqual([['ah', 'vomar']]);
  });

  it('links Listings with the same EAN even when their names differ', async () => {
    const groups = await productsFor(
      [
        aListing({ store: 'ah', name: 'Campina Botergoud gezouten roomboter', sizeText: '250 g', ean: '8712800049304' }),
        aListing({ store: 'dirk', name: 'Campina Botergoud gezouten', sizeText: '250 g', ean: '8712800049304' }),
      ],
      'campina botergoud',
    );

    expect(storesPerProduct(groups)).toEqual([['ah', 'dirk']]);
  });

  it('does not link Listings with different EANs even when their names agree', async () => {
    const groups = await productsFor(
      [
        aListing({ store: 'ah', name: 'Campina Halfvolle melk', sizeText: '1 l', ean: '8712800000001' }),
        aListing({ store: 'jumbo', name: 'Campina Halfvolle melk', sizeText: '1 l', ean: '8712800000002' }),
      ],
      'campina melk',
    );

    expect(groups).toHaveLength(2);
  });

  it('never matches Store brand items', async () => {
    const groups = await productsFor(
      [
        aListing({ store: 'dirk', name: "G'woon Halfvolle melk", sizeText: '1 liter' }),
        aListing({ store: 'vomar', name: "G'woon Halfvolle melk", sizeText: '1 liter' }),
        aListing({ store: 'ah', name: 'AH Halfvolle melk', sizeText: '1 l' }),
      ],
      'halfvolle melk',
    );

    expect(groups.map((g) => g.productId)).toEqual([null, null, null]);
    expect(storesPerProduct(groups).sort()).toEqual([['ah'], ['dirk'], ['vomar']]);
  });

  it('never links two Listings of the same Store into one Product', async () => {
    const groups = await productsFor(
      [
        aListing({ store: 'jumbo', storeListingId: '1', name: 'Campina Halfvolle melk', sizeText: '1 l' }),
        aListing({ store: 'jumbo', storeListingId: '2', name: 'Campina Halfvolle melk', sizeText: '1 l' }),
      ],
      'campina melk',
    );

    expect(groups).toHaveLength(2);
  });
});

describe('Matching the recorded Baseline catalogue', () => {
  async function searchRecorded(query: string) {
    const api = createTestApp({
      baseline: new CheckjebonPriceSource({ download: async () => readRecording('checkjebon-sample.json') }),
    });
    await api.post('/api/catalogue/import');
    return (await api.get(`/api/search?q=${encodeURIComponent(query)}`)).body.products as ProductGroup[];
  }

  it('links the AH and Jumbo salted butter, and keeps the unsalted one apart', async () => {
    const groups = await searchRecorded('campina botergoud roomboter');

    expect(groups.map((g) => g.listings.map((l) => `${l.store.code}: ${l.name}`).sort())).toEqual(
      expect.arrayContaining([
        ['ah: Campina Botergoud gezouten roomboter', 'jumbo: Campina Botergoud Gezouten Roomboter 250 g'],
        ['ah: Campina Botergoud ongezouten roomboter', 'jumbo: Campina Botergoud Ongezouten Roomboter 250 g'],
      ]),
    );
  });

  it('links Coca-Cola Zero 1,5 L at three Stores', async () => {
    const groups = await searchRecorded('coca cola zero');

    expect(storesPerProduct(groups)).toContainEqual(['ah', 'dirk', 'jumbo']);
  });
});

describe('Search grouped by Product', () => {
  it('shows a Product with its Listings at other Stores, even where their names miss the query', async () => {
    const groups = await productsFor(
      [
        aListing({ store: 'ah', name: 'Campina Halfvolle melk', sizeText: '1 l', priceCents: 149 }),
        aListing({ store: 'vomar', name: 'Campina halfv. melk', sizeText: '1 L', priceCents: 139 }),
      ],
      'halfvolle',
    );

    expect(groups).toEqual([
      expect.objectContaining({
        name: 'Campina Halfvolle melk',
        listings: [
          expect.objectContaining({ store: expect.objectContaining({ code: 'vomar' }), priceCents: 139 }),
          expect.objectContaining({ store: expect.objectContaining({ code: 'ah' }), priceCents: 149 }),
        ],
      }),
    ]);
  });

  it('keeps Matches when the catalogue is imported again', async () => {
    const api = createTestApp({
      listings: [
        aListing({ store: 'ah', name: 'Campina Roomboter gezouten 250g', sizeText: '250 g' }),
        aListing({ store: 'jumbo', name: 'Campina gezouten roomboter 250 gram' }),
      ],
    });
    await api.post('/api/catalogue/import');
    await api.post('/api/catalogue/import');

    const res = await api.get('/api/search?q=campina%20roomboter');

    expect(storesPerProduct(res.body.products)).toEqual([['ah', 'jumbo']]);
  });

  it('links a Listing that appears in a later import to the existing Product', async () => {
    const api = createTestApp({
      listings: [aListing({ store: 'ah', name: 'Campina Roomboter gezouten 250g', sizeText: '250 g' })],
    });
    await api.post('/api/catalogue/import');
    api.baseline.listings.push(aListing({ store: 'jumbo', name: 'Campina gezouten roomboter 250 gram' }));
    await api.post('/api/catalogue/import');

    const res = await api.get('/api/search?q=campina%20roomboter');

    expect(storesPerProduct(res.body.products)).toEqual([['ah', 'jumbo']]);
  });
});
