import { describe, expect, it } from 'vitest';
import { aFolderOffer, aListing, anOffer, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// ADR-0014: a Store that stops being used (the Owner stops allowing it, or the Household stops
// choosing it) keeps everything and disappears from everything but Settings. Seam: the HTTP API
// of the real app (Seam 1), plus the Offer fetch command; "nothing is deleted" is also checked
// by counting rows, as that is what the criterion says.

const melkAh = aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' });
const melkDirk = aListing({ store: 'dirk', name: 'Campina Halfvolle melk', priceCents: 119, sizeText: '1 l' });
const kaasDirk = aListing({ store: 'dirk', name: 'Old Amsterdam plakken', priceCents: 429, sizeText: '150 g' });
const pastaAh = aListing({ store: 'ah', name: 'Barilla Spaghetti', priceCents: 189, sizeText: '500 g' });
const melkOffer = anOffer(melkDirk, { mechanism: { kind: 'straight_price', priceCents: 89 }, description: 'voor 0.89' });

const listings = [melkAh, melkDirk, kaasDirk, pastaAh];

async function aHousehold() {
  const connectors = [new FakeConnector('ah', [melkAh, pastaAh]), new FakeConnector('dirk', [melkDirk, kaasDirk], [melkOffer]).serveFolder([aFolderOffer({ store: 'dirk', name: 'Dirk groenten' })])];
  const api = createTestApp({ listings, connectors });
  await api.refreshCatalogue();
  return api;
}

type Api = Awaited<ReturnType<typeof aHousehold>>;

const useOnly = (api: Api, ...used: string[]) => api.patch('/api/settings/stores', { used });
const names = (found: Array<{ name: string }>) => found.map((l) => l.name);

async function addToList(api: Api, query: string): Promise<number> {
  const [first] = (await api.get(`/api/search?q=${encodeURIComponent(query)}`)).body.results as Array<{ id: number }>;
  return (await api.post('/api/list/items', { listingId: first!.id })).body.id;
}

const count = (api: Api, table: string) => (api.deps.db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;

describe('A Store the Household stops using', () => {
  it('keeps every row: Listings, Price history, Offers, Matches and the Household’s choices', async () => {
    const api = await aHousehold();
    await api.fetchOffers();
    await addToList(api, 'old amsterdam');
    const tables = ['listings', 'price_history', 'offers', 'matches', 'household_pairs', 'items', 'settings'];
    const before = tables.map((table) => count(api, table));

    await useOnly(api, 'ah');

    expect(tables.map((table) => count(api, table))).toEqual(before);
  });

  it('is gone from search', async () => {
    const api = await aHousehold();
    await useOnly(api, 'ah');
    const { results, products } = (await api.get('/api/search?q=melk')).body;
    expect(results.map((l: { store: { code: string } }) => l.store.code)).toEqual(['ah']);
    expect(products).toHaveLength(1);
    expect((await api.get('/api/search?q=old amsterdam')).body.results).toEqual([]);
  });

  it('is gone from the Candidates, each Product showing only the Stores in use', async () => {
    const api = await aHousehold();
    await useOnly(api, 'ah');
    const { candidates } = (await api.get('/api/list/autocomplete?q=melk')).body;
    expect(candidates).toHaveLength(1);
    expect(candidates[0].listings.map((l: { store: { code: string } }) => l.store.code)).toEqual(['ah']);
    expect((await api.get('/api/list/autocomplete?q=old amsterdam')).body.candidates).toEqual([]);
  });

  it('is not compared on the List: a cheaper unused Store is not the best option', async () => {
    const api = await aHousehold();
    const melk = await addToList(api, 'melk');
    const cheapest = async () => (await api.get('/api/list')).body.items.find((i: { id: number }) => i.id === melk).comparison.best.store.code;
    await api.patch('/api/settings/stores', { used: ['ah', 'dirk'] });
    expect(await cheapest()).toBe('dirk');
    await useOnly(api, 'ah');
    expect(await cheapest()).toBe('ah');
  });

  it('is not used in Trip assignment', async () => {
    const api = await aHousehold();
    await addToList(api, 'melk');
    await useOnly(api, 'ah');
    const trip = (await api.post('/api/trips')).body;
    expect(trip.items.map((i: { best: { store: { code: string } } }) => i.best.store.code)).toEqual(['ah']);
    expect(trip.items[0].options.map((o: { store: { code: string } }) => o.store.code)).toEqual(['ah']);
  });

  it('sends no Offer alert for an Offer there', async () => {
    const api = await aHousehold();
    await addToList(api, 'melk');
    expect((await api.fetchOffers()).body.watchedOnOffer).toHaveLength(1);
    await useOnly(api, 'ah');
    expect((await api.fetchOffers()).body.watchedOnOffer).toEqual([]);
    expect((await api.get('/api/watches/on-offer')).body.products).toEqual([]);
  });

  it('is not named by the “prices may be old” banner', async () => {
    const api = await aHousehold();
    const named = async () => (await api.get('/api/catalogue/status')).body.storesWithOldPrices.map((s: { store: { code: string } }) => s.store.code);
    api.clock.set(new Date('2026-12-30T09:00:00Z'));
    expect(await named()).toEqual(['ah', 'dirk']);
    await useOnly(api, 'ah');
    expect(await named()).toEqual(['ah']);
  });

  it('is not on the Offers page', async () => {
    const api = await aHousehold();
    await addToList(api, 'melk');
    await api.fetchOffers();
    const stores = async () => (await api.get('/api/offers/this-week')).body.stores.map((s: { store: { code: string } }) => s.store.code);
    const listingOffers = async () => (await api.get('/api/offers')).body.offers.map((o: { store: { code: string } }) => o.store.code);
    expect(await stores()).toEqual(['dirk']);
    expect(await listingOffers()).toEqual(['dirk']);
    await useOnly(api, 'ah');
    expect(await stores()).toEqual([]);
    expect(await listingOffers()).toEqual([]);
  });

  it('leaves an Item only that Store sells on the List, Picked, marked as at a Store the Household does not use', async () => {
    const api = await aHousehold();
    const kaas = await addToList(api, 'old amsterdam');
    await useOnly(api, 'ah');

    const { items } = (await api.get('/api/list')).body;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: kaas, picked: true, onlyAtUnusedStore: { code: 'dirk', name: 'Dirk' }, comparison: null });
    expect(names([items[0].product])).toEqual(['Old Amsterdam plakken']);
  });

  it('has Validation put that Item on the Trip as not matched, with that reason', async () => {
    const api = await aHousehold();
    const kaas = await addToList(api, 'old amsterdam');
    await addToList(api, 'spaghetti');
    await useOnly(api, 'ah');

    const trip = (await api.post('/api/trips')).body;
    expect(trip.notMatched).toEqual([
      { itemId: kaas, name: 'Old Amsterdam plakken', quantity: 1, reason: 'unused_store', soldAt: [{ code: 'dirk', name: 'Dirk' }] },
    ]);
    expect(trip.items.map((i: { name: string }) => i.name)).toEqual(['Barilla Spaghetti']);
  });

  it('only compares an Item another Store in use also sells', async () => {
    const api = await aHousehold();
    await addToList(api, 'melk');
    await useOnly(api, 'ah');
    const { items } = (await api.get('/api/list')).body;
    expect(items[0].onlyAtUnusedStore).toBeNull();
    expect(items[0].comparison.best.store.code).toBe('ah');
  });

  it('works out a draft Trip again without the Store, and leaves a confirmed Trip as it is', async () => {
    const api = await aHousehold();
    await api.patch('/api/settings/stores', { used: ['ah', 'dirk'] });
    await addToList(api, 'old amsterdam');
    const draft = (await api.post('/api/trips')).body;
    expect(draft.items).toHaveLength(1);
    await useOnly(api, 'ah');
    expect((await api.get(`/api/trips/${draft.id}`)).body).toMatchObject({ items: [], notMatched: [{ reason: 'unused_store' }] });

    await api.patch('/api/settings/stores', { used: ['ah', 'dirk'] });
    const confirmed = (await api.post(`/api/trips/${draft.id}/confirm`)).body;
    await useOnly(api, 'ah');
    const after = (await api.get(`/api/trips/${draft.id}`)).body;
    expect(after.storeLists).toEqual(confirmed.storeLists);
    expect(after.items.map((i: { best: { store: { code: string } } }) => i.best.store.code)).toEqual(['dirk']);
  });

  it('comes back exactly where it was when chosen again', async () => {
    const api = await aHousehold();
    const kaas = await addToList(api, 'old amsterdam');
    await useOnly(api, 'ah');
    await api.patch('/api/settings/stores', { used: ['ah', 'dirk'] });
    const item = (await api.get('/api/list')).body.items[0];
    expect(item).toMatchObject({ id: kaas, picked: true, onlyAtUnusedStore: null });
    expect(item.comparison.best.store.code).toBe('dirk');
  });
});

describe('A Household keeps at least one chosen Store', () => {
  it('cannot stop using its last Store', async () => {
    const api = await aHousehold();
    expect((await useOnly(api)).status).toBe(400);
    expect((await api.get('/api/settings/stores')).body.stores.filter((s: { used: boolean }) => s.used)).toHaveLength(2);
  });

  it('is told by the List, when the Owner takes away its last one, that there is no Store to compare at', async () => {
    const api = await aHousehold();
    await useOnly(api, 'ah');
    await addToList(api, 'melk');
    expect((await api.get('/api/list')).body.noStoreToCompare).toBe(false);

    await api.patch('/api/settings/stores', { allowed: ['dirk'] });

    const list = (await api.get('/api/list')).body;
    expect(list.noStoreToCompare).toBe(true);
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ picked: true, comparison: null });
  });
});

describe('A Store the Owner stops allowing', () => {
  it('stays chosen by the Household but unused, and is told once', async () => {
    const api = await aHousehold();
    await api.patch('/api/settings/stores', { allowed: ['ah'] });

    const settings = (await api.get('/api/settings/stores')).body;
    expect(settings.stores.find((s: { code: string }) => s.code === 'dirk')).toMatchObject({ allowed: false, used: true });
    expect(settings.notices).toEqual([{ store: { code: 'dirk', name: 'Dirk' }, reason: 'not_allowed' }]);
    expect((await api.get('/api/search?q=old amsterdam')).body.results).toEqual([]);

    expect((await api.post('/api/settings/stores/notices/told')).status).toBe(200);
    expect((await api.get('/api/settings/stores')).body.notices).toEqual([]);
  });

  it('gets its Households’ choice back when it is allowed again, and tells again if it stops once more', async () => {
    const api = await aHousehold();
    await api.patch('/api/settings/stores', { allowed: ['ah'] });
    await api.post('/api/settings/stores/notices/told');

    await api.patch('/api/settings/stores', { allowed: ['ah', 'dirk'] });
    expect((await api.get('/api/search?q=old amsterdam')).body.results).toHaveLength(1);
    expect((await api.get('/api/settings/stores')).body.notices).toEqual([]);

    await api.patch('/api/settings/stores', { allowed: ['ah'] });
    expect((await api.get('/api/settings/stores')).body.notices).toHaveLength(1);
  });

  it('stays chosen when the Household changes its other Stores meanwhile', async () => {
    const api = await aHousehold();
    await api.patch('/api/settings/stores', { allowed: ['ah'] });
    await useOnly(api, 'ah');
    await api.patch('/api/settings/stores', { allowed: ['ah', 'dirk'] });
    expect((await api.get('/api/search?q=old amsterdam')).body.results).toHaveLength(1);
  });

  it('keeps every row', async () => {
    const api = await aHousehold();
    const tables = ['listings', 'price_history', 'matches', 'household_stores'];
    const before = tables.map((table) => count(api, table));
    await api.patch('/api/settings/stores', { allowed: ['ah'] });
    expect(tables.map((table) => count(api, table))).toEqual(before);
  });
});
