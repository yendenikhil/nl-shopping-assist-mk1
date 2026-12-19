import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { categoryAnswer, fakeAhRange, recordedAh } from '../../support/fake-ah-range.ts';
import { createTestApp } from '../../support/test-app.ts';

// The real AhConnector over recorded responses, seen through the app.

/** AH's Listings as Checkjebon has them: old prices, and some AH no longer sells. */
const ah = (storeListingId: string, name: string, sizeText: string) =>
  aListing({ store: 'ah', storeListingId, name, sizeText, priceCents: 50 });
const popcorn = ah('wi198412', 'Valle del sole Popcorn mais', '900 g'); // on the second category page
const nurofen = ah('wi210716', 'Nurofen 400 Mg ibuprofen tablet migraine', '24 stuks'); // only by id
const pils = ah('wi189766', 'Raak Gazeuse campagne pils', '0,75 l'); // no longer in the assortment
const wortelen = ah('wi806', 'Wortelen heel fijn', '340 g'); // gone, and still in its category
const spread = ah('wi999999', 'Heinz Sandwich spread', '300 g'); // AH does not return it by id

/** The same good at Dirk, dearer than AH's refreshed price. */
const atDirk = (listing: typeof popcorn) => ({
  ...listing,
  store: 'dirk' as const,
  storeListingId: `d-${listing.storeListingId}`,
  priceCents: 1500,
});

type TestApp = ReturnType<typeof createTestApp>;
type Found = { id: number; productId: number; store: { code: string }; priceCents: number; name: string };

const search = async (api: TestApp, q: string): Promise<Found[]> =>
  (await api.get(`/api/search?q=${encodeURIComponent(q)}`)).body.results;
const atAh = async (api: TestApp, q: string) => (await search(api, q)).find((l) => l.store.code === 'ah')!;

/** An app with those Listings, each AH one linked to Dirk's. */
async function holdingAhListings(answer?: (path: string) => Response) {
  const { connector } = fakeAhRange(answer);
  const all = [popcorn, nurofen, pils, wortelen, spread];
  const api = createTestApp({ connectors: [connector], listings: [...all, ...all.map(atDirk)] });
  await api.refreshCatalogue();
  for (const listing of all) {
    const found = await search(api, listing.name);
    const at = (store: string) => found.find((l) => l.store.code === store)!.id;
    await api.post('/api/matches/link', { listingId: at('dirk'), otherListingId: at('ah') });
  }
  api.clock.set('2026-12-19T02:00:00Z');
  return api;
}

/** The Store each Item of the List would be bought at, by its name. */
const offeredAt = async (api: TestApp) =>
  Object.fromEntries(
    (await api.get('/api/list')).body.items.map((item: { product: { name: string }; comparison?: { best: { store: { code: string } } } }) => [
      item.product.name,
      item.comparison?.best.store.code,
    ]),
  );

describe("A Catalogue refresh of AH's", () => {
  it('adds new products and updates known ones, which keep their id, Product and Matches', async () => {
    const api = await holdingAhListings();
    const before = await atAh(api, 'popcorn');
    const nurofenBefore = await atAh(api, 'nurofen');

    const res = await api.post('/api/catalogue/refresh/ah');

    expect(res.body).toEqual({ store: 'ah', listings: 4, created: 2, updated: 2 });
    expect(await atAh(api, 'popcorn')).toMatchObject({ id: before.id, productId: before.productId, priceCents: 279 });
    // Missing from every category, so looked up by id.
    expect(await atAh(api, 'nurofen')).toMatchObject({ id: nurofenBefore.id, productId: nurofenBefore.productId, priceCents: 999 });
    const { products } = (await api.get('/api/search?q=popcorn')).body;
    expect(products).toHaveLength(1);
    expect(products[0].listings.map((l: Found) => l.store.code)).toEqual(['ah', 'dirk']);
    expect(await atAh(api, 'komkommer')).toMatchObject({ priceCents: 89 });
    // AH gives this one no shelf price, so it is left out.
    expect(await search(api, 'prei-kerrie soep')).toEqual([]);
  });

  it('offers a Listing AH still sells by id, and none that AH dropped or does not return', async () => {
    const api = await holdingAhListings();
    for (const listing of [popcorn, nurofen, pils, wortelen, spread]) {
      await api.post('/api/list/items', { listingId: (await atAh(api, listing.name)).id });
    }

    await api.post('/api/catalogue/refresh/ah');

    const expected = {
      [popcorn.name]: 'ah',
      [nurofen.name]: 'ah',
      [pils.name]: 'dirk',
      [wortelen.name]: 'dirk',
      [spread.name]: 'dirk',
    };
    expect(await offeredAt(api)).toEqual(expected);

    // AH still answers by id for some it dropped; a Price check must not take them for sold again.
    api.clock.set('2026-12-19T09:00:00Z');
    await api.post('/api/list/price-check');
    expect(await offeredAt(api)).toEqual(expected);
  });

  it('changes nothing when AH blocks a request partway', async () => {
    const api = await holdingAhListings((path) => (path.includes('taxonomyId=1057&') ? new Response('', { status: 403 }) : recordedAh(path)));

    const res = await api.post('/api/catalogue/refresh/ah');

    expect(res).toEqual({ status: 502, body: { error: 'AH /mobile-services/product/search/v2: HTTP 403', kind: 'blocked' } });
    expect(await atAh(api, 'popcorn')).toMatchObject({ priceCents: 50 });
    expect(await search(api, 'komkommer')).toEqual([]);
  });

  it("refuses an answer with fewer than 80% of the last refresh's Listings", async () => {
    let shrunk = false;
    const api = await holdingAhListings((path) => {
      if (!shrunk || !path.includes('taxonomyId=')) return recordedAh(path);
      return categoryAnswer([{ webshopId: 54074, title: 'AH Komkommer', priceBeforeBonus: 0.89 }]);
    });
    await api.post('/api/catalogue/refresh/ah');

    shrunk = true;
    api.clock.set('2026-12-25T02:00:00Z');
    const res = await api.post('/api/catalogue/refresh/ah');

    // Komkommer from the categories, and the one AH still returns by id.
    expect(res.body).toEqual({ error: 'Only 2 Listings, under 80% of the 4 of the last refresh', kind: 'other' });
  });
});
