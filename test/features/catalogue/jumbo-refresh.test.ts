import { describe, expect, it } from 'vitest';
import { fakeJumbo, jumboSelling } from '../../support/fake-jumbo.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// The real JumboConnector over a fake transport, seen through the app.

/** A Jumbo Listing as Checkjebon has it. */
const atJumbo = (storeListingId: string, name: string, priceCents = 100) =>
  aListing({ store: 'jumbo', storeListingId, name, priceCents, sizeText: '100 g' });

type TestApp = ReturnType<typeof createTestApp>;
type Found = { id: number; store: { code: string }; storeListingId: string; priceCents: number };

const search = async (api: TestApp, q: string): Promise<Found[]> =>
  (await api.get(`/api/search?q=${encodeURIComponent(q)}`)).body.results;

/** `count` Jumbo Listings named "Product 1" and up, at 100 cents. */
const many = (count: number) => Array.from({ length: count }, (_, i) => atJumbo(`${i + 1}PAK`, `Product ${i + 1}`));

/** Every product of `jumboSelling` is called "Toko Lien Rendang 100 g" once refreshed. */
const pricesOf = async (api: TestApp) =>
  Object.fromEntries((await search(api, 'rendang')).map((l) => [l.storeListingId, l.priceCents]));

describe("A Catalogue refresh of Jumbo's", () => {
  it('updates the price of every known Jumbo Listing', async () => {
    const known = many(45);
    const now = Object.fromEntries(known.map((l, i) => [l.storeListingId, 200 + i]));
    const { connector } = fakeJumbo(jumboSelling(now));
    const api = createTestApp({ connectors: [connector], listings: known });
    await api.post('/api/catalogue/import');

    const res = await api.post('/api/catalogue/refresh/jumbo');

    expect(res).toEqual({ status: 200, body: { store: 'jumbo', listings: 45, created: 0, updated: 45 } });
    expect(await pricesOf(api)).toEqual(now);
  });

  it('no longer offers a Listing Jumbo does not return', async () => {
    // Its name and size are those a refresh gives it, so that it is Matched with Dirk's.
    const jumbo = atJumbo('1PAK', 'Toko Lien Rendang 100 g', 150);
    const dirk = aListing({ store: 'dirk', storeListingId: '1', name: 'Toko Lien Rendang', priceCents: 300, sizeText: '100 g' });
    // Enough other Listings that one going missing is not a short answer.
    const others = Object.fromEntries(many(8).map((l) => [l.storeListingId.replace('PAK', 'ZK'), 100]));
    let selling: Record<string, number> = { ...others, '1PAK': 150 };
    const { connector } = fakeJumbo((query, variables) => jumboSelling(selling)(query, variables));
    const otherListings = Object.keys(others).map((sku) => atJumbo(sku, `Other ${sku}`));
    const api = createTestApp({ connectors: [connector], listings: [jumbo, dirk, ...otherListings] });
    await api.post('/api/catalogue/import');
    await api.post('/api/catalogue/refresh/jumbo');
    const listingId = (await search(api, 'rendang')).find((l) => l.storeListingId === '1PAK')!.id;
    await api.post('/api/list/items', { listingId });
    const offeredAt = async () => (await api.get('/api/list')).body.items[0].comparison?.best.store.code;
    expect(await offeredAt()).toBe('jumbo');

    api.clock.advanceDays(7);
    selling = others;
    const res = await api.post('/api/catalogue/refresh/jumbo');

    expect(res.body).toMatchObject({ listings: 8 });
    expect(await offeredAt()).toBe('dirk');
  });

  it('writes nothing and asks no more once Jumbo blocks it', async () => {
    const known = many(45);
    const selling = jumboSelling(Object.fromEntries(known.map((l) => [l.storeListingId, 200])));
    // The first 20 are answered, the next request is refused.
    const { connector, sent } = fakeJumbo((query, variables) =>
      variables.s0 === '1PAK' ? selling(query, variables) : new Response('Access Denied', { status: 403 }),
    );
    const api = createTestApp({ connectors: [connector], listings: known });
    await api.post('/api/catalogue/import');

    const res = await api.post('/api/catalogue/refresh/jumbo');

    expect(res).toEqual({ status: 502, body: { error: 'Jumbo: HTTP 403', kind: 'blocked' } });
    expect(sent).toHaveLength(2);
    expect(Object.values(Object.fromEntries((await search(api, 'product')).map((l) => [l.storeListingId, l.priceCents])))).toEqual(
      known.map(() => 100),
    );
  });

  it("keeps Jumbo's Price history from before the refresh", async () => {
    const { connector } = fakeJumbo(jumboSelling({ '1PAK': 200 }));
    const api = createTestApp({ connectors: [connector], listings: many(1), now: '2026-12-01T07:00:00Z' });
    await api.post('/api/catalogue/import');
    api.clock.set('2026-12-11T02:00:00Z');

    await api.post('/api/catalogue/refresh/jumbo');

    const id = (await search(api, 'rendang'))[0]!.id;
    expect((await api.get(`/api/listings/${id}/price-history`)).body.points).toEqual([
      { date: '2026-12-01', priceCents: 100 },
      { date: '2026-12-11', priceCents: 200 },
    ]);
  });
});
