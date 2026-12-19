import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../../src/db/database.ts';
import { aFolderOffer, aListing, dropping, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// What a Store no longer sells is not offered (#75): not found, not added.

const atAh = aListing({ store: 'ah', storeListingId: 'wi1', name: 'Toko Lien Rendang', priceCents: 100, sizeText: '100 g' });
const atDirk = aListing({ store: 'dirk', storeListingId: '1', name: 'Toko Lien Rendang', priceCents: 300, sizeText: '100 g' });
const others = Array.from({ length: 8 }, (_, i) => aListing({ store: 'ah', storeListingId: `wi${100 + i}`, name: `Product ${i}` }));

type TestApp = ReturnType<typeof createTestApp>;

const search = async (api: TestApp, q: string) => (await api.get(`/api/search?q=${encodeURIComponent(q)}`)).body;

const stores = (listings: Array<{ store: { code: string } }>) => listings.map((listing) => listing.store.code);

/** AH has stopped selling the rendang it sold a week ago; Dirk still sells it. */
async function ahDroppedTheRendang(connectors: FakeConnector[] = []) {
  const api = createTestApp({ listings: [atAh, atDirk, ...others], connectors });
  await api.refreshCatalogue();
  const before = (await search(api, 'rendang')).results;
  const gone = before.find((l: { store: { code: string } }) => l.store.code === 'ah').id as number;
  api.clock.advanceDays(1);
  api.range.listings = dropping(api.range.listings, atAh);
  await api.refreshCatalogue();
  return { api, gone };
}

describe('A Listing its Store no longer sells', () => {
  it('is not found by search', async () => {
    const { api } = await ahDroppedTheRendang();

    const { results, products } = await search(api, 'rendang');

    expect(stores(results)).toEqual(['dirk']);
    expect(products.map((p: { listings: Array<{ store: { code: string } }> }) => stores(p.listings))).toEqual([['dirk']]);
  });

  it('is not offered by autocomplete', async () => {
    const { api } = await ahDroppedTheRendang();

    const { candidates } = (await api.get('/api/list/autocomplete?q=rendang')).body;

    expect(candidates).toEqual([expect.objectContaining({ priceCents: 300 })]);
    expect(stores(candidates[0].listings)).toEqual(['dirk']);
  });

  it('cannot be added to the List, chosen as a fallback or swapped to', async () => {
    const { api, gone } = await ahDroppedTheRendang();

    const added = await api.post('/api/list/items', { listingId: gone });
    const item = (await api.post('/api/list/items', { listingId: (await search(api, 'Product 1')).results[0].id })).body;

    expect(added.status).toBe(400);
    expect((await api.patch(`/api/list/items/${item.id}`, { fallbackListingId: gone })).status).toBe(400);
    expect((await api.put(`/api/list/items/${item.id}/product`, { listingId: gone })).status).toBe(400);
  });

  it("is not added from the Store's Offer folder", async () => {
    const ah = new FakeConnector('ah').serveFolder([
      aFolderOffer({ store: 'ah', storeListingId: 'wi1', name: atAh.name, validFrom: '2026-12-01', validUntil: '2026-12-31' }),
    ]);
    const { api } = await ahDroppedTheRendang([ah]);
    await api.post('/api/offers/fetch');

    const [{ offers }] = (await api.get('/api/offers/this-week')).body.stores;

    expect(offers).toEqual([expect.objectContaining({ listingId: null, inCatalogue: false })]);
  });
});

describe('A retired Listing', () => {
  it('cannot be added to the List or chosen as a fallback', async () => {
    const db = openDatabase(':memory:');
    const api = createTestApp({ db, listings: others });
    await api.refreshCatalogue();
    // Kept from a hand-entered price (#73), at a Store with no refresh yet.
    db.exec(`INSERT INTO listings (store, store_listing_id, name, price_cents, size_text, url, search_text, updated_at)
             VALUES ('vomar', 'retired:99', 'Kaas van de boer', 0, '', '', 'kaas van de boer', '2026-12-01T00:00:00.000Z')`);
    const retired = Number(db.prepare(`SELECT id FROM listings WHERE store_listing_id = 'retired:99'`).get()!.id);
    const item = (await api.post('/api/list/items', { listingId: (await search(api, 'Product 1')).results[0].id })).body;

    expect((await api.post('/api/list/items', { listingId: retired })).status).toBe(400);
    expect((await api.patch(`/api/list/items/${item.id}`, { fallbackListingId: retired })).status).toBe(400);
  });
});
