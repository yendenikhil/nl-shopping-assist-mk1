import { describe, expect, it } from 'vitest';
import type { StoreCode } from '../../../src/stores.ts';
import type { SourceListing } from '../../../src/price-sources/price-source.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

type Api = ReturnType<typeof createTestApp>;

/** One Product sold at several Stores: same name and Pack size, so the Matcher links them. */
function aProductAt(name: string, sizeText: string, prices: Partial<Record<StoreCode, number>>): SourceListing[] {
  return Object.entries(prices).map(([store, priceCents]) =>
    aListing({ store: store as StoreCode, name, sizeText, priceCents }),
  );
}

/** A fresh app with the catalogue imported. */
async function aShopper(listings: SourceListing[]): Promise<Api> {
  const api = createTestApp({ listings });
  await api.post('/api/catalogue/import');
  return api;
}

/** Puts the first search hit on the List, the way a shopper does. */
async function addToList(api: Api, query: string, body: Record<string, unknown> = {}): Promise<number> {
  const res = await api.get(`/api/search?q=${encodeURIComponent(query)}`);
  const [first] = res.body.results as Array<{ id: number }>;
  if (!first) throw new Error(`nothing found for ${query}`);
  const added = await api.post('/api/list/items', { listingId: first.id, ...body });
  return added.body.id;
}

interface TripItem {
  itemId: number;
  name: string;
  reason: string;
  best: { store: { code: string }; effectivePriceCents: number };
}

/** Each Item's assigned Store, by Item name. */
function storesOf(trip: { items: TripItem[] }): Record<string, string> {
  return Object.fromEntries(trip.items.map((item) => [item.name, item.best.store.code]));
}

function itemNamed(trip: { items: TripItem[] }, name: string): TripItem {
  const item = trip.items.find((i) => i.name === name);
  if (!item) throw new Error(`no Item ${name} on the Trip`);
  return item;
}

// Kaas is only sold at AH, so AH is the Trip's main Store.
const kaasOnlyAtAh = aListing({ store: 'ah', name: 'Old Amsterdam plakken', priceCents: 429, sizeText: '150 g' });

describe('Store assignment: the move threshold', () => {
  it("doesn't move an Item off the main Store to save €0.30", async () => {
    const api = await aShopper([kaasOnlyAtAh, ...aProductAt('Campina Halfvolle melk', '1 l', { ah: 149, jumbo: 119 })]);
    await addToList(api, 'old amsterdam');
    await addToList(api, 'halfvolle');

    const trip = (await api.post('/api/trips')).body;

    expect(storesOf(trip)).toEqual({ 'Old Amsterdam plakken': 'ah', 'Campina Halfvolle melk': 'ah' });
    expect(itemNamed(trip, 'Campina Halfvolle melk')).toMatchObject({ reason: 'move_threshold', best: { effectivePriceCents: 149 } });
  });

  it('moves an Item to another Store to save €0.60', async () => {
    const api = await aShopper([kaasOnlyAtAh, ...aProductAt('Campina Halfvolle melk', '1 l', { ah: 149, jumbo: 89 })]);
    await addToList(api, 'old amsterdam');
    await addToList(api, 'halfvolle');

    const trip = (await api.post('/api/trips')).body;

    expect(storesOf(trip)).toEqual({ 'Old Amsterdam plakken': 'ah', 'Campina Halfvolle melk': 'jumbo' });
    expect(itemNamed(trip, 'Campina Halfvolle melk').reason).toBe('cheapest');
  });

  it('uses the move threshold from the settings', async () => {
    const api = await aShopper([kaasOnlyAtAh, ...aProductAt('Campina Halfvolle melk', '1 l', { ah: 149, jumbo: 119 })]);
    await addToList(api, 'old amsterdam');
    await addToList(api, 'halfvolle');

    const saved = await api.patch('/api/settings', { moveThresholdCents: 25 });
    expect(saved.status).toBe(200);
    const trip = (await api.post('/api/trips')).body;

    expect(storesOf(trip)).toEqual({ 'Old Amsterdam plakken': 'ah', 'Campina Halfvolle melk': 'jumbo' });
  });
});

describe('Store assignment: the Store cap', () => {
  // Each is cheapest at a different Store, by well over the move threshold.
  const koffie = aProductAt('Douwe Egberts Aroma rood', '500 g', { ah: 500, jumbo: 300, lidl: 600 });
  const thee = aProductAt('Pickwick Engelse melange', '20 stuks', { ah: 300, jumbo: 300, lidl: 100 });
  const pasta = aProductAt('Barilla Spaghetti n5', '500 g', { ah: 100, jumbo: 200, lidl: 200 });
  const hagelslagOnlyAtVomar = aListing({ store: 'vomar', name: 'De Ruijter Hagelslag puur', priceCents: 299, sizeText: '390 g' });

  async function shopperWithThreeItems(): Promise<Api> {
    const api = await aShopper([...koffie, ...thee, ...pasta]);
    await addToList(api, 'aroma rood');
    await addToList(api, 'engelse melange');
    await addToList(api, 'spaghetti');
    return api;
  }

  it('never uses a 3rd Store with a cap of 2, even when it would save more', async () => {
    const api = await shopperWithThreeItems();

    const trip = (await api.post('/api/trips')).body;

    expect(storesOf(trip)).toEqual({
      'Douwe Egberts Aroma rood': 'jumbo',
      'Pickwick Engelse melange': 'lidl',
      'Barilla Spaghetti n5': 'jumbo',
    });
    expect(itemNamed(trip, 'Barilla Spaghetti n5')).toMatchObject({ reason: 'store_cap', best: { effectivePriceCents: 200 } });
  });

  it('uses the Store cap from the settings', async () => {
    const api = await shopperWithThreeItems();

    await api.patch('/api/settings', { storeCap: 3 });
    const threeStores = (await api.post('/api/trips')).body;
    expect(new Set(Object.values(storesOf(threeStores)))).toEqual(new Set(['ah', 'jumbo', 'lidl']));

    await api.patch('/api/settings', { storeCap: 1 });
    const oneStore = (await api.post('/api/trips')).body;
    expect(new Set(Object.values(storesOf(oneStore)))).toEqual(new Set(['jumbo']));
  });

  it("counts a Store brand item's Store toward the cap", async () => {
    const pindakaas = aListing({ store: 'ah', name: 'AH Pindakaas', priceCents: 189, sizeText: '600 g' });
    const api = await aShopper([pindakaas, ...koffie, ...thee]);
    await addToList(api, 'pindakaas');
    await addToList(api, 'aroma rood');
    await addToList(api, 'engelse melange');

    const trip = (await api.post('/api/trips')).body;

    expect(storesOf(trip)).toEqual({
      'AH Pindakaas': 'ah',
      'Douwe Egberts Aroma rood': 'jumbo',
      'Pickwick Engelse melange': 'ah',
    });
    expect(itemNamed(trip, 'AH Pindakaas').reason).toBe('store_brand');
    expect(itemNamed(trip, 'Pickwick Engelse melange').reason).toBe('store_cap');
  });

  it('picks Stores so every Item can still be bought, when the cap allows', async () => {
    const api = await aShopper([hagelslagOnlyAtVomar, ...koffie, ...thee]);
    await addToList(api, 'hagelslag');
    await addToList(api, 'aroma rood');
    await addToList(api, 'engelse melange');

    const trip = (await api.post('/api/trips')).body;

    expect(trip.notMatched).toEqual([]);
    expect(storesOf(trip)['De Ruijter Hagelslag puur']).toBe('vomar');
    expect(new Set(Object.values(storesOf(trip))).size).toBe(2);
  });

  it('leaves an Item not matched when only a Store beyond the cap sells it', async () => {
    const api = await aShopper([hagelslagOnlyAtVomar, ...koffie, ...thee]);
    await addToList(api, 'hagelslag');
    await addToList(api, 'aroma rood');
    await addToList(api, 'engelse melange');
    await api.patch('/api/settings', { storeCap: 1 });

    const trip = (await api.post('/api/trips')).body;

    expect(new Set(Object.values(storesOf(trip)))).toEqual(new Set(['jumbo']));
    expect(trip.notMatched.map((i: { name: string }) => i.name)).toEqual(['De Ruijter Hagelslag puur']);
    expect(trip.notMatched[0]).toMatchObject({ reason: 'store_cap', soldAt: [{ code: 'vomar', name: 'Vomar' }] });
  });
});

describe('Store assignment: Store brand items and the Store cap', () => {
  const ahPindakaas = aListing({ store: 'ah', name: 'AH Pindakaas', priceCents: 189, sizeText: '600 g' });
  const jumboMelk = aListing({ store: 'jumbo', name: 'Jumbo Halfvolle melk', priceCents: 109, sizeText: '1 l' });
  const lidlYoghurt = aListing({ store: 'lidl', name: 'Milbona Yoghurt naturel', priceCents: 99, sizeText: '500 g' });

  it('never uses more Stores than the cap, even when Store brand items force them', async () => {
    const api = await aShopper([ahPindakaas, jumboMelk, lidlYoghurt]);
    await addToList(api, 'pindakaas');
    await addToList(api, 'halfvolle melk');
    await addToList(api, 'yoghurt naturel');

    const trip = (await api.post('/api/trips')).body;

    // The Items added first keep their Stores; the one that would need a 3rd Store is not matched.
    expect(storesOf(trip)).toEqual({ 'AH Pindakaas': 'ah', 'Jumbo Halfvolle melk': 'jumbo' });
    expect(trip.notMatched).toEqual([
      expect.objectContaining({ name: 'Milbona Yoghurt naturel', reason: 'store_cap' }),
    ]);
  });

  it('keeps every Store brand item whose Store the Trip already uses', async () => {
    const ahYoghurt = aListing({ store: 'ah', name: 'AH Yoghurt naturel', priceCents: 89, sizeText: '500 g' });
    const api = await aShopper([ahPindakaas, jumboMelk, ahYoghurt, lidlYoghurt]);
    await addToList(api, 'pindakaas');
    await addToList(api, 'halfvolle melk');
    await addToList(api, 'milbona');
    await addToList(api, 'ah yoghurt');

    const trip = (await api.post('/api/trips')).body;

    expect(Object.keys(storesOf(trip)).sort()).toEqual(['AH Pindakaas', 'AH Yoghurt naturel', 'Jumbo Halfvolle melk']);
    expect(trip.notMatched.map((i: { reason: string }) => i.reason)).toEqual(['store_cap']);
  });
});
