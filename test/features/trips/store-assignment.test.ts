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
const worstOnlyAtAh = aListing({ store: 'ah', name: 'Unox Rookworst', priceCents: 249, sizeText: '275 g' });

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
    expect(itemNamed(trip, 'Campina Halfvolle melk').reason).toBe('cheaper_elsewhere');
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

describe('Store assignment: the move threshold per Item', () => {
  const melk = (jumboCents: number) => aProductAt('Campina Halfvolle melk', '1 l', { ah: 149, jumbo: jumboCents });
  const koffie = aProductAt('Douwe Egberts Aroma rood', '500 g', { ah: 500, jumbo: 300 });

  it('moves only the Items that save the threshold, between the same two Stores', async () => {
    // Koffie (€2.00 cheaper) brings Jumbo into the Trip; melk saves 10 cents there and stays at AH.
    const api = await aShopper([kaasOnlyAtAh, ...melk(139), ...koffie]);
    await addToList(api, 'old amsterdam');
    await addToList(api, 'halfvolle');
    await addToList(api, 'aroma rood');

    const trip = (await api.post('/api/trips')).body;

    expect(storesOf(trip)).toEqual({
      'Old Amsterdam plakken': 'ah',
      'Campina Halfvolle melk': 'ah',
      'Douwe Egberts Aroma rood': 'jumbo',
    });
    expect(itemNamed(trip, 'Campina Halfvolle melk').reason).toBe('move_threshold');
    expect(itemNamed(trip, 'Douwe Egberts Aroma rood').reason).toBe('cheaper_elsewhere');
  });

  it('judges the saving for the Item\'s quantity', async () => {
    // 20 cents cheaper per piece: 2 pieces save 40 cents (stays), 3 save 60 cents (moves).
    const api = await aShopper([kaasOnlyAtAh, ...melk(129)]);
    await addToList(api, 'old amsterdam');
    const melkId = await addToList(api, 'halfvolle', { quantity: 2 });

    const two = (await api.post('/api/trips')).body;
    expect(storesOf(two)['Campina Halfvolle melk']).toBe('ah');

    await api.patch(`/api/list/items/${melkId}`, { quantity: 3 });
    const three = (await api.get('/api/trips/latest')).body; // the open draft follows the List
    expect(storesOf(three)['Campina Halfvolle melk']).toBe('jumbo');
    expect(itemNamed(three, 'Campina Halfvolle melk')).toMatchObject({ best: { effectivePriceCents: 387 }, reason: 'cheaper_elsewhere' });
  });

  it('moves a 40 cent saving once the setting is lowered, and keeps a 60 cent one once it is raised', async () => {
    const api = await aShopper([kaasOnlyAtAh, ...melk(109)]);
    await addToList(api, 'old amsterdam');
    await addToList(api, 'halfvolle');

    await api.patch('/api/settings', { moveThresholdCents: 40 });
    expect(storesOf((await api.post('/api/trips')).body)['Campina Halfvolle melk']).toBe('jumbo');

    await api.patch('/api/settings', { moveThresholdCents: 70 });
    expect(storesOf((await api.get('/api/trips/latest')).body)['Campina Halfvolle melk']).toBe('ah');
  });

  it('sends an Item the main Store does not sell to its cheapest Trip Store, whatever the saving', async () => {
    const hagelAtJumboAndDirk = [
      aListing({ store: 'jumbo', name: 'De Ruijter Hagelslag puur', priceCents: 279, sizeText: '390 g' }),
      aListing({ store: 'dirk', name: 'De Ruijter Hagelslag puur', priceCents: 280, sizeText: '390 g' }),
    ];
    // AH is the main Store (it sells kaas and melk); koffie brings Jumbo in.
    const api = await aShopper([kaasOnlyAtAh, worstOnlyAtAh, ...melk(139), ...koffie, ...hagelAtJumboAndDirk]);
    await addToList(api, 'old amsterdam');
    await addToList(api, 'rookworst');
    await addToList(api, 'halfvolle');
    await addToList(api, 'aroma rood');
    await addToList(api, 'hagelslag');

    const trip = (await api.post('/api/trips')).body;

    expect(storesOf(trip)['De Ruijter Hagelslag puur']).toBe('jumbo');
    expect(itemNamed(trip, 'De Ruijter Hagelslag puur').reason).toBe('not_at_main_store');
  });

  it('keeps the main Store consistent when an option is rejected', async () => {
    const api = await aShopper([kaasOnlyAtAh, worstOnlyAtAh, ...melk(139)]);
    await addToList(api, 'old amsterdam');
    await addToList(api, 'rookworst');
    await addToList(api, 'halfvolle');
    const first = (await api.post('/api/trips')).body;
    const melkItem = itemNamed(first, 'Campina Halfvolle melk');
    const ahOption = (melkItem as unknown as { options: Array<{ listingId: number; store: { code: string } }> }).options.find(
      (o) => o.store.code === 'ah',
    )!;

    // Rejecting the AH option leaves Jumbo; the Trip is replanned, so Jumbo joins as a Trip Store.
    const replanned = (await api.post(`/api/trips/${first.id}/items/${melkItem.itemId}/rejections`, { listingId: ahOption.listingId })).body;

    expect(storesOf(replanned)).toEqual({ 'Old Amsterdam plakken': 'ah', 'Unox Rookworst': 'ah', 'Campina Halfvolle melk': 'jumbo' });
    expect(itemNamed(replanned, 'Campina Halfvolle melk').reason).toBe('not_at_main_store');
  });

  it("keeps a Store brand item at its Store and treats the other Trip Store's Items against the main Store", async () => {
    const ahPindakaas = aListing({ store: 'ah', name: 'AH Pindakaas', priceCents: 189, sizeText: '600 g' });
    const api = await aShopper([ahPindakaas, ...melk(129), ...koffie]);
    await addToList(api, 'pindakaas');
    await addToList(api, 'halfvolle');
    await addToList(api, 'aroma rood');

    const trip = (await api.post('/api/trips')).body;

    // AH is forced (and main). Melk saves 20 cents at Jumbo: stays. Koffie saves 200: moves.
    expect(storesOf(trip)).toEqual({
      'AH Pindakaas': 'ah',
      'Campina Halfvolle melk': 'ah',
      'Douwe Egberts Aroma rood': 'jumbo',
    });
    expect(itemNamed(trip, 'AH Pindakaas').reason).toBe('store_brand');
  });

  it('proposes an Upsize pack at the main Store when its Jumbo price saves less than the threshold', async () => {
    const boter = (store: StoreCode, priceCents: number, sizeText: string) =>
      aListing({ store, storeListingId: `boter-${store}-${sizeText}`, name: 'Campina Botergoud gezouten', priceCents, sizeText });
    const api = await aShopper([
      kaasOnlyAtAh,
      boter('ah', 355, '250 g'),
      boter('jumbo', 340, '250 g'),
      boter('ah', 568, '500 g'),
      boter('jumbo', 550, '500 g'),
    ]);
    await addToList(api, 'old amsterdam');
    const res = await api.get('/api/search?q=botergoud');
    const small = (res.body.results as Array<{ id: number; sizeText: string; store: { code: string } }>).find(
      (r) => r.sizeText === '250 g' && r.store.code === 'ah',
    )!;
    await api.post('/api/list/items', { listingId: small.id });

    const trip = (await api.post('/api/trips')).body;
    const item = trip.items.find((i: { name: string }) => i.name === 'Campina Botergoud gezouten');

    expect(item.best.store.code).toBe('ah');
    expect(item.suggestions).toEqual([
      expect.objectContaining({ kind: 'upsize', option: expect.objectContaining({ store: { code: 'ah', name: 'AH' }, priceCents: 568 }), savingsCents: 142 }),
    ]);
  });
});

describe('Store assignment: the Store cap', () => {
  // Each is cheapest at a different Store, by well over the move threshold.
  const koffie = aProductAt('Douwe Egberts Aroma rood', '500 g', { ah: 500, jumbo: 300, dirk: 600 });
  const thee = aProductAt('Pickwick Engelse melange', '20 stuks', { ah: 300, jumbo: 300, dirk: 100 });
  const pasta = aProductAt('Barilla Spaghetti n5', '500 g', { ah: 100, jumbo: 200, dirk: 200 });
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
    await api.patch('/api/settings', { storeCap: 2 });

    const trip = (await api.post('/api/trips')).body;

    expect(storesOf(trip)).toEqual({
      'Douwe Egberts Aroma rood': 'jumbo',
      'Pickwick Engelse melange': 'dirk',
      'Barilla Spaghetti n5': 'jumbo',
    });
    expect(itemNamed(trip, 'Barilla Spaghetti n5')).toMatchObject({ reason: 'store_cap', best: { effectivePriceCents: 200 } });
  });

  it('defaults to a cap of 3 Stores, so a 4th Store is not used even when it would save more', async () => {
    const wijn = aProductAt('Gall Wijn rood', '750 ml', { ah: 100, jumbo: 300, dirk: 300, vomar: 300 });
    const rijst = aProductAt('Lassie Rijst', '1 kg', { ah: 300, jumbo: 100, dirk: 300, vomar: 300 });
    const brood = aProductAt('Bolletje Beschuit', '300 g', { ah: 300, jumbo: 300, dirk: 100, vomar: 300 });
    const kaas = aProductAt('Old Amsterdam Kaas', '500 g', { ah: 400, jumbo: 400, dirk: 400, vomar: 200 });
    const api = await aShopper([...wijn, ...rijst, ...brood, ...kaas]);
    for (const q of ['gall wijn', 'lassie rijst', 'beschuit', 'old amsterdam']) await addToList(api, q);

    const trip = (await api.post('/api/trips')).body;

    expect(new Set(Object.values(storesOf(trip))).size).toBe(3);
    expect(itemNamed(trip, 'Old Amsterdam Kaas')).toMatchObject({ reason: 'store_cap' });
    expect((await api.get('/api/settings')).body.storeCap).toBe(3);
  });

  it('uses the Store cap from the settings', async () => {
    const api = await shopperWithThreeItems();

    await api.patch('/api/settings', { storeCap: 3 });
    const threeStores = (await api.post('/api/trips')).body;
    expect(new Set(Object.values(storesOf(threeStores)))).toEqual(new Set(['ah', 'jumbo', 'dirk']));

    await api.patch('/api/settings', { storeCap: 1 });
    const oneStore = (await api.get('/api/trips/latest')).body;
    expect(new Set(Object.values(storesOf(oneStore)))).toEqual(new Set(['jumbo']));
  });

  it("counts a Store brand item's Store toward the cap", async () => {
    const pindakaas = aListing({ store: 'ah', name: 'AH Pindakaas', priceCents: 189, sizeText: '600 g' });
    const api = await aShopper([pindakaas, ...koffie, ...thee]);
    await api.patch('/api/settings', { storeCap: 2 });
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
    await api.patch('/api/settings', { storeCap: 2 });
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
  const vomarYoghurt = aListing({ store: 'vomar', name: 'Vomar Yoghurt naturel', priceCents: 99, sizeText: '500 g' });

  it('never uses more Stores than the cap, even when Store brand items force them', async () => {
    const api = await aShopper([ahPindakaas, jumboMelk, vomarYoghurt]);
    await api.patch('/api/settings', { storeCap: 2 });
    await addToList(api, 'pindakaas');
    await addToList(api, 'halfvolle melk');
    await addToList(api, 'yoghurt naturel');

    const trip = (await api.post('/api/trips')).body;

    // The Items added first keep their Stores; the one that would need a 3rd Store is not matched.
    expect(storesOf(trip)).toEqual({ 'AH Pindakaas': 'ah', 'Jumbo Halfvolle melk': 'jumbo' });
    expect(trip.notMatched).toEqual([
      expect.objectContaining({ name: 'Vomar Yoghurt naturel', reason: 'store_cap' }),
    ]);
  });

  it('keeps every Store brand item whose Store the Trip already uses', async () => {
    const ahYoghurt = aListing({ store: 'ah', name: 'AH Yoghurt naturel', priceCents: 89, sizeText: '500 g' });
    const api = await aShopper([ahPindakaas, jumboMelk, ahYoghurt, vomarYoghurt]);
    await api.patch('/api/settings', { storeCap: 2 });
    await addToList(api, 'pindakaas');
    await addToList(api, 'halfvolle melk');
    await addToList(api, 'vomar yoghurt');
    await addToList(api, 'ah yoghurt');

    const trip = (await api.post('/api/trips')).body;

    expect(Object.keys(storesOf(trip)).sort()).toEqual(['AH Pindakaas', 'AH Yoghurt naturel', 'Jumbo Halfvolle melk']);
    expect(trip.notMatched.map((i: { reason: string }) => i.reason)).toEqual(['store_cap']);
  });
});
