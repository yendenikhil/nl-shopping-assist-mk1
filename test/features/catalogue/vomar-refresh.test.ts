import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { fakeVomar, recordedVomar } from '../../support/fake-vomar.ts';
import { createTestApp } from '../../support/test-app.ts';

// The real VomarConnector over recorded responses, seen through the app.

/** The recorded main group, plus Brinta Havermout so a Listing the app already has comes back. */
const rangeWithHavermout = (path: string) => {
  if (path !== '/api/products?department=10&mainGroup=100') return recordedVomar(path);
  const havermout = { articleNumber: 118213, description: 'Brinta Havermout', contents: '450', unit: 'gram', price: 2.39 };
  return Response.json({ products: [havermout], total: 1 });
};

/** Vomar's Listing as Checkjebon has it, and another Store's Listing of the same Product. */
const checkjebonHavermout = aListing({
  store: 'vomar',
  storeListingId: '118213',
  name: 'Brinta havermout 450  gram',
  priceCents: 199,
  url: 'https://www.vomar.nl/producten/voorraadkast/x/x/118213',
});
const dirkHavermout = aListing({ store: 'dirk', storeListingId: '1', name: 'Brinta Havermout', priceCents: 259, sizeText: '450 g' });
const ahServetten = aListing({ store: 'ah', storeListingId: 'wi2', name: 'Finess Servetten Wit 2 Laags', sizeText: '50 stuks' });

type TestApp = ReturnType<typeof createTestApp>;
type Found = { id: number; productId: number; store: { code: string }; priceCents: number };

const search = async (api: TestApp, q: string): Promise<Found[]> =>
  (await api.get(`/api/search?q=${encodeURIComponent(q)}`)).body.results;
const atVomar = async (api: TestApp, q: string) => (await search(api, q)).find((l) => l.store.code === 'vomar')!;

describe("A Catalogue refresh of Vomar's", () => {
  it("makes Vomar's products findable by search and autocomplete with their price, Pack size and link", async () => {
    const { connector } = fakeVomar();
    const api = createTestApp({ connectors: [connector] });

    const res = await api.post('/api/catalogue/refresh/vomar');

    expect(res.body).toEqual({ store: 'vomar', listings: 2, created: 2, updated: 0 });
    const expected = {
      store: { code: 'vomar', name: 'Vomar' },
      name: 'Finess Servetten Wit 2 Laags',
      priceCents: 98,
      sizeText: '50 stuks',
      packSize: { amount: 50, unit: 'piece', text: '50 stuks' },
      url: 'https://www.vomar.nl/producten/x/x/x/134980',
    };
    expect(await search(api, 'servetten 2 laags')).toEqual([expect.objectContaining(expected)]);
    const { candidates } = (await api.get('/api/list/autocomplete?q=servetten%202%20laags')).body;
    expect(candidates).toEqual([expect.objectContaining(expected)]);
  });

  it("keeps an existing Vomar Listing's id, Product and Matches, and matches new ones to Products", async () => {
    const { connector } = fakeVomar(rangeWithHavermout);
    const api = createTestApp({ connectors: [connector], listings: [checkjebonHavermout, dirkHavermout, ahServetten] });
    await api.post('/api/catalogue/import');
    const before = await atVomar(api, 'havermout');
    const dirk = (await search(api, 'havermout')).find((l) => l.store.code === 'dirk')!;
    await api.post('/api/matches/link', { listingId: dirk.id, otherListingId: before.id });
    const linked = await atVomar(api, 'havermout');

    await api.post('/api/catalogue/refresh/vomar');

    expect(await atVomar(api, 'havermout')).toMatchObject({ id: before.id, productId: linked.productId, priceCents: 239 });
    const { products } = (await api.get('/api/search?q=havermout')).body;
    expect(products).toHaveLength(1);
    expect(products[0].listings.map((l: Found) => l.store.code)).toEqual(['vomar', 'dirk']);
    const servetten = (await search(api, 'servetten 2 laags')).map((l) => [l.store.code, l.productId]);
    expect(servetten).toHaveLength(2);
    expect(servetten[0]![1]).toBe(servetten[1]![1]);
  });

  it('covers Vomar Items in a Price check', async () => {
    let havermoutCosts = 2.39;
    const { connector, sent } = fakeVomar((path) => {
      if (path !== '/api/products/118213') return rangeWithHavermout(path);
      return Response.json({ articleNumber: 118213, description: 'Brinta Havermout', contents: '450', unit: 'gram', price: havermoutCosts });
    });
    const api = createTestApp({ connectors: [connector] });
    await api.post('/api/catalogue/refresh/vomar');
    await api.post('/api/list/items', { listingId: (await atVomar(api, 'havermout')).id });

    havermoutCosts = 1.99;
    api.clock.set('2026-12-09T09:00:00Z');
    sent.length = 0;
    const res = await api.post('/api/list/price-check');

    expect(res.body.stores).toEqual([{ store: { code: 'vomar', name: 'Vomar' }, checked: 1, unchecked: 0 }]);
    expect(sent.map((r) => r.url)).toEqual(['https://www.vomar.nl/api/products/118213']);
    expect(await atVomar(api, 'havermout')).toMatchObject({ priceCents: 199, liveAt: '2026-12-09T09:00:00.000Z' });
  });
});
