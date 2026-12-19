import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../../src/db/database.ts';
import { StoreBlockedError, StoreNetworkError } from '../../../src/price-sources/price-source.ts';
import { aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const havermout = aListing({
  store: 'vomar',
  storeListingId: '118213',
  name: 'Brinta Havermout',
  priceCents: 239,
  sizeText: '450 gram',
});
const servetten = aListing({
  store: 'vomar',
  storeListingId: '134980',
  name: 'Finess Servetten Wit 2 Laags',
  priceCents: 98,
  sizeText: '50 stuks',
});

type TestApp = ReturnType<typeof createTestApp>;

const search = async (api: TestApp, q: string) => (await api.get(`/api/search?q=${encodeURIComponent(q)}`)).body.results;

/** `count` Vomar Listings, the same ones each time. */
const range = (count: number) =>
  Array.from({ length: count }, (_, i) => aListing({ store: 'vomar', storeListingId: `${1000 + i}`, name: `Product ${i}` }));

describe('Catalogue refresh', () => {
  it("puts the Store's whole range in the Catalogue and says how many Listings came", async () => {
    const vomar = new FakeConnector('vomar').serveRange([havermout, servetten]);
    const api = createTestApp({ connectors: [vomar] });

    const res = await api.post('/api/catalogue/refresh/vomar');

    expect(res).toEqual({ status: 200, body: { store: 'vomar', listings: 2, created: 2, updated: 0 } });
    expect(await search(api, 'havermout')).toEqual([
      expect.objectContaining({ priceCents: 239, sizeText: '450 gram', url: havermout.url, liveAt: null }),
    ]);
  });

  // A Store that leaves the size out of one answer (Jumbo's shampoos have none) says nothing about it.
  it.each([
    ['a Catalogue refresh', (api: TestApp) => api.post('/api/catalogue/refresh/vomar')],
    ['a Price check', (api: TestApp) => api.post('/api/list/price-check')],
  ])("keeps a Listing's Pack size when %s brings no size text", async (_, fetchPrices) => {
    const vomar = new FakeConnector('vomar', [havermout]).serveRange([havermout]);
    const api = createTestApp({ connectors: [vomar] });
    await api.post('/api/catalogue/refresh/vomar');
    const [found] = await search(api, 'havermout');
    await api.post('/api/list/items', { listingId: found.id });

    const noSize = { ...havermout, priceCents: 249, sizeText: '' };
    vomar.listings = [noSize];
    vomar.range = [noSize];
    await fetchPrices(api);

    expect(await search(api, 'havermout')).toEqual([
      expect.objectContaining({ priceCents: 249, sizeText: '450 gram', packSize: found.packSize, comparable: true }),
    ]);
  });

  it.each([
    { kind: 'blocked', error: new StoreBlockedError('Vomar: HTTP 403') },
    { kind: 'network', error: new StoreNetworkError('fetch failed') },
    { kind: 'other', error: new Error('boom') },
  ])('changes nothing when the Store fails ($kind), and says why', async ({ kind, error }) => {
    const vomar = new FakeConnector('vomar').serveRange([havermout]);
    const api = createTestApp({ connectors: [vomar], now: '2026-12-11T02:00:00Z' });
    await api.post('/api/catalogue/refresh/vomar');

    api.clock.set('2026-12-18T02:00:00Z');
    vomar.failWith = error;
    const res = await api.post('/api/catalogue/refresh/vomar');

    expect(res).toEqual({ status: 502, body: { error: error.message, kind } });
    expect(await search(api, 'havermout')).toEqual([
      expect.objectContaining({ priceCents: 239, updatedAt: '2026-12-11T02:00:00.000Z' }),
    ]);
    expect((await api.get('/api/catalogue/refreshes')).body.refreshes).toContainEqual({
      store: 'vomar',
      lastSuccess: { at: '2026-12-11T02:00:00.000Z', listings: 1 },
      lastAttempt: { at: '2026-12-18T02:00:00.000Z', error: error.message, kind },
    });
  });

  it("refuses an answer with fewer than 80% of the last refresh's Listings", async () => {
    const vomar = new FakeConnector('vomar').serveRange(range(10));
    const api = createTestApp({ connectors: [vomar] });
    await api.post('/api/catalogue/refresh/vomar');

    vomar.range = range(7);
    const res = await api.post('/api/catalogue/refresh/vomar');

    expect(res).toEqual({
      status: 502,
      body: { error: 'Only 7 Listings, under 80% of the 10 of the last refresh', kind: 'other' },
    });
    vomar.range = range(8);
    expect((await api.post('/api/catalogue/refresh/vomar')).body).toMatchObject({ listings: 8 });
  });

  it("has no such limit at a Store's first refresh, however much the Catalogue holds", async () => {
    const api = createTestApp({ listings: range(10), connectors: [new FakeConnector('vomar').serveRange(range(1))] });
    await api.post('/api/catalogue/import');

    const res = await api.post('/api/catalogue/refresh/vomar');

    expect(res.body).toEqual({ store: 'vomar', listings: 1, created: 0, updated: 1 });
  });

  it('refuses an empty answer, even the first time', async () => {
    const api = createTestApp({ connectors: [new FakeConnector('vomar').serveRange([])] });

    const res = await api.post('/api/catalogue/refresh/vomar');

    expect(res).toEqual({ status: 502, body: { error: 'The Store answered with no Listings', kind: 'other' } });
  });

  it('counts a Listing the Store answers twice once', async () => {
    const api = createTestApp({ connectors: [new FakeConnector('vomar').serveRange([havermout, servetten, havermout])] });

    const res = await api.post('/api/catalogue/refresh/vomar');

    expect(res.body).toEqual({ store: 'vomar', listings: 2, created: 2, updated: 0 });
  });

  it('refuses a Store it cannot refresh', async () => {
    const api = createTestApp({ connectors: [new FakeConnector('ah')] });

    expect(await api.post('/api/catalogue/refresh/ah')).toEqual({ status: 400, body: { error: 'No Catalogue refresh for "ah"' } });
    expect((await api.post('/api/catalogue/refresh/lidl')).status).toBe(400);
  });
});

describe('Sold now after a Catalogue refresh', () => {
  const ahHavermout = aListing({ store: 'ah', storeListingId: 'wi1', name: 'Brinta Havermout', priceCents: 300, sizeText: '450 g' });
  // Enough other Listings that one going missing is not a short answer.
  const others = range(8);

  /** Vomar refreshed on Friday the 11th, its havermout (matched to AH's) on the List. */
  async function aShopper() {
    const vomar = new FakeConnector('vomar').serveRange([havermout, ...others]);
    const ah = new FakeConnector('ah').serveRange([ahHavermout]);
    const dirk = new FakeConnector('dirk').serveRange([]);
    const api = createTestApp({ connectors: [ah, dirk, vomar], now: '2026-12-11T02:00:00Z' });
    await api.post('/api/catalogue/refresh/ah');
    await api.post('/api/catalogue/refresh/vomar');
    const found = await search(api, 'havermout');
    const listingId = found.find((l: { store: { code: string } }) => l.store.code === 'vomar').id as number;
    await api.post('/api/list/items', { listingId });
    return { api, ah, vomar, listingId };
  }

  /** The Store the List's one Item would be bought at. */
  const offeredAt = async (api: TestApp) => (await api.get('/api/list')).body.items[0].comparison?.best.store.code;

  it('leaves out a Listing missing from the latest refresh, and brings it back with its history and Match', async () => {
    const { api, vomar, listingId } = await aShopper();
    expect(await offeredAt(api)).toBe('vomar');

    api.clock.set('2026-12-18T02:00:00Z');
    vomar.range = others;
    await api.post('/api/catalogue/refresh/vomar');
    expect(await offeredAt(api)).toBe('ah');

    api.clock.set('2026-12-25T02:00:00Z');
    vomar.range = [havermout, ...others];
    await api.post('/api/catalogue/refresh/vomar');

    expect(await offeredAt(api)).toBe('vomar');
    expect((await api.get(`/api/listings/${listingId}/price-history`)).body.points).toEqual([
      { date: '2026-12-11', priceCents: 239 },
      { date: '2026-12-25', priceCents: 239 },
    ]);
    const { products } = (await api.get('/api/search?q=havermout')).body;
    expect(products).toEqual([expect.objectContaining({ listings: expect.any(Array) })]);
    expect(products[0].listings.map((l: { id: number }) => l.id)).toContain(listingId);
    expect(products[0].listings).toHaveLength(2);
  });

  it("is not changed by another Store's refresh or failure", async () => {
    const { api, ah } = await aShopper();

    api.clock.set('2026-12-18T02:00:00Z');
    await api.post('/api/catalogue/refresh/ah');
    ah.failWith = new StoreBlockedError('AH: HTTP 403');
    await api.post('/api/catalogue/refresh/ah');
    await api.post('/api/catalogue/refresh/dirk');
    await api.post('/api/catalogue/import');

    expect(await offeredAt(api)).toBe('vomar');
  });

  it('counts a Listing seen since the last refresh', async () => {
    const { api, vomar, listingId } = await aShopper();
    api.clock.set('2026-12-18T02:00:00Z');
    vomar.range = others;
    await api.post('/api/catalogue/refresh/vomar');

    // "Check live prices" in search asks the Store about this very Listing.
    api.clock.set('2026-12-18T09:00:00Z');
    vomar.listings = [havermout];
    await api.post('/api/listings/refresh', { listingIds: [listingId] });

    expect(await offeredAt(api)).toBe('vomar');
  });
});

describe('A Baseline catalogue import after a Catalogue refresh', () => {
  it('leaves a refreshed Store untouched and still updates the Stores not yet refreshed', async () => {
    const boter = aListing({ store: 'dirk', storeListingId: '1341', name: 'Campina Botergoud gezouten', priceCents: 355 });
    const api = createTestApp({ listings: [boter], connectors: [new FakeConnector('vomar').serveRange([havermout])], now: '2026-12-11T02:00:00Z' });
    await api.post('/api/catalogue/refresh/vomar');

    // Well over the day a live price is kept: only the refresh protects Vomar here.
    api.clock.set('2026-12-15T07:00:00Z');
    api.baseline.listings = [
      { ...havermout, priceCents: 179, url: 'https://example.test/frozen' },
      aListing({ store: 'vomar', storeListingId: '999', name: 'Brinta Havermout oud' }),
      { ...boter, priceCents: 329 },
    ];
    const res = await api.post('/api/catalogue/import');

    expect(res.body).toEqual({ listings: 1, created: 1, updated: 0 });
    expect(await search(api, 'havermout')).toEqual([
      expect.objectContaining({ priceCents: 239, url: havermout.url, updatedAt: '2026-12-11T02:00:00.000Z' }),
    ]);
    expect(await search(api, 'botergoud')).toEqual([expect.objectContaining({ priceCents: 329 })]);
  });

  it("no longer dates a refreshed Store's prices by when its Checkjebon part froze", async () => {
    const vomar = new FakeConnector('vomar').serveRange([havermout]);
    const api = createTestApp({ listings: [havermout], connectors: [vomar], now: '2026-11-01T07:00:00Z' });
    await api.post('/api/catalogue/import');
    api.clock.set('2026-12-10T07:00:00Z');
    await api.post('/api/catalogue/import');
    expect((await api.get('/api/catalogue/status')).body.frozenStores).toHaveLength(1);

    api.clock.set('2026-12-11T02:00:00Z');
    await api.post('/api/catalogue/refresh/vomar');

    expect(await search(api, 'havermout')).toEqual([expect.objectContaining({ priceAt: '2026-12-11T02:00:00.000Z' })]);
    expect((await api.get('/api/catalogue/status')).body.frozenStores).toEqual([]);
  });
});

// Checkjebon's prices for AH, Dirk and Vomar stood still for months, so their Price history would
// make real prices look On Offer (#72). The owner agreed to deleting it (#75).
describe('Price history at a first Catalogue refresh', () => {
  const at = (store: 'ah' | 'dirk' | 'vomar' | 'jumbo', storeListingId: string, priceCents = 100) =>
    aListing({ store, storeListingId, name: `Product ${storeListingId}`, priceCents });
  const listings = [at('ah', 'wi1'), at('dirk', '1'), at('dirk', '2'), at('jumbo', '1PAK'), at('vomar', '1'), at('vomar', '2')];

  /** Price history points from imports on 1 and 2 December; nothing refreshed yet. */
  async function twoImports(connectors: FakeConnector[]) {
    const api = createTestApp({ listings, connectors, now: '2026-12-01T07:00:00Z' });
    await api.post('/api/catalogue/import');
    api.clock.advanceDays(1);
    await api.post('/api/catalogue/import');
    api.clock.set('2026-12-11T02:00:00Z');
    return api;
  }

  async function idOf(api: TestApp, store: string, name: string): Promise<number> {
    const found = await search(api, name);
    return found.find((l: { store: { code: string }; name: string }) => l.store.code === store && l.name === name).id;
  }

  const days = async (api: TestApp, id: number) =>
    (await api.get(`/api/listings/${id}/price-history`)).body.points.map((p: { date: string }) => p.date);

  it.each(['ah', 'dirk', 'vomar'] as const)("drops %s's earlier points, also of Listings the answer lacks", async (store) => {
    const first = listings.find((l) => l.store === store)!;
    const gone = at(store, '9');
    const connector = new FakeConnector(store).serveRange([first]);
    const api = await twoImports([connector]);
    api.baseline.listings = [...listings, gone];
    api.clock.set('2026-12-03T07:00:00Z');
    await api.post('/api/catalogue/import');
    api.clock.set('2026-12-11T02:00:00Z');

    await api.post(`/api/catalogue/refresh/${store}`);

    expect(await days(api, await idOf(api, store, first.name))).toEqual(['2026-12-11']);
    expect(await days(api, await idOf(api, store, gone.name))).toEqual([]);
  });

  it("keeps the history of a Listing ever fetched live, and every other Store's", async () => {
    const dirk = new FakeConnector('dirk', [at('dirk', '2')]).serveRange([at('dirk', '1'), at('dirk', '2')]);
    const api = await twoImports([dirk]);
    api.clock.set('2026-12-03T09:00:00Z');
    await api.post('/api/listings/refresh', { listingIds: [await idOf(api, 'dirk', 'Product 2')] });
    api.clock.set('2026-12-11T02:00:00Z');

    await api.post('/api/catalogue/refresh/dirk');

    expect(await days(api, await idOf(api, 'dirk', 'Product 2'))).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-11']);
    expect(await days(api, await idOf(api, 'vomar', 'Product 1'))).toEqual(['2026-12-01', '2026-12-02']);
  });

  it("keeps Jumbo's", async () => {
    const api = await twoImports([new FakeConnector('jumbo').serveRange([at('jumbo', '1PAK')])]);

    await api.post('/api/catalogue/refresh/jumbo');

    expect(await days(api, await idOf(api, 'jumbo', 'Product 1PAK'))).toEqual(['2026-12-01', '2026-12-02', '2026-12-11']);
  });

  it('drops nothing at a later refresh, or when the first one fails', async () => {
    const vomar = new FakeConnector('vomar').serveRange([at('vomar', '1')]);
    const api = await twoImports([vomar]);
    const id = await idOf(api, 'vomar', 'Product 1');

    vomar.failWith = new Error('boom');
    await api.post('/api/catalogue/refresh/vomar');
    expect(await days(api, id)).toEqual(['2026-12-01', '2026-12-02']);

    vomar.failWith = undefined;
    await api.post('/api/catalogue/refresh/vomar');
    api.clock.set('2026-12-18T02:00:00Z');
    await api.post('/api/catalogue/refresh/vomar');

    expect(await days(api, id)).toEqual(['2026-12-11', '2026-12-18']);
  });
});

describe('A refreshed price and a live one', () => {
  it('replaces a price fetched live hours before, and is not labelled live; a later live fetch is', async () => {
    const vomar = new FakeConnector('vomar', [{ ...havermout, priceCents: 199 }]).serveRange([havermout]);
    const api = createTestApp({ connectors: [vomar], now: '2026-12-10T15:00:00Z' });
    await api.post('/api/catalogue/refresh/vomar');
    const [{ id }] = await search(api, 'havermout');
    await api.post('/api/listings/refresh', { listingIds: [id] });

    api.clock.set('2026-12-11T02:00:00Z');
    await api.post('/api/catalogue/refresh/vomar');

    expect(await search(api, 'havermout')).toEqual([expect.objectContaining({ priceCents: 239, liveAt: null })]);
    expect((await api.get(`/api/listings/${id}/price-history`)).body.points.at(-1)).toEqual({ date: '2026-12-11', priceCents: 239 });

    api.clock.set('2026-12-11T09:00:00Z');
    await api.post('/api/listings/refresh', { listingIds: [id] });
    expect(await search(api, 'havermout')).toEqual([
      expect.objectContaining({ priceCents: 199, liveAt: '2026-12-11T09:00:00.000Z' }),
    ]);
  });
});

describe('What a Catalogue refresh tells the Store and the shopper', () => {
  it("gives the Connector every Listing the Catalogue has of its Store, so it can ask about ones it can't list", async () => {
    const db = openDatabase(':memory:');
    const jumbo = new FakeConnector('jumbo').serveRange([aListing({ store: 'jumbo', storeListingId: '1PAK', name: 'Melk' })]);
    const api = createTestApp({ db, connectors: [jumbo], listings: [...jumbo.range, havermout] });
    await api.post('/api/catalogue/import');
    // A Listing kept from a hand-entered price (#73) is not one the Store knows.
    db.exec(`INSERT INTO listings (store, store_listing_id, name, price_cents, size_text, url, search_text, updated_at)
             VALUES ('jumbo', 'retired:99', 'Kaas', 0, '', '', 'kaas', '2026-12-01T00:00:00.000Z')`);

    await api.post('/api/catalogue/refresh/jumbo');

    expect(jumbo.knownRefs).toEqual([[{ store: 'jumbo', storeListingId: '1PAK' }]]);
  });

  it('shows "Connector broken" for a Store whose refresh failed, until one succeeds', async () => {
    const vomar = new FakeConnector('vomar').serveRange([havermout]);
    const api = createTestApp({ connectors: [vomar], now: '2026-12-11T02:00:00Z' });
    vomar.failWith = new StoreBlockedError('Vomar: HTTP 403');
    await api.post('/api/catalogue/refresh/vomar');

    expect((await api.get('/api/connectors')).body.broken).toEqual([
      { store: { code: 'vomar', name: 'Vomar' }, since: '2026-12-11T02:00:00.000Z', error: 'Vomar: HTTP 403' },
    ]);

    vomar.failWith = undefined;
    await api.post('/api/catalogue/refresh/vomar');
    expect((await api.get('/api/connectors')).body.broken).toEqual([]);
  });
});
