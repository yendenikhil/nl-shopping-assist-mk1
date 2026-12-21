import { describe, expect, it } from 'vitest';
import { fakeDirkRange, recordedDirkRange } from '../../support/fake-dirk.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// The real DirkConnector over recorded responses, seen through the app.

/** Dirk Listings as Checkjebon has them. Neither is in the recorded sitemap; Dirk still sells 1473. */
const checkjebonKattenvoer = aListing({
  store: 'dirk',
  storeListingId: '1473',
  name: 'Purina One Kattenvoer senior kip',
  priceCents: 549,
  url: 'https://www.dirk.nl/boodschappen/x/x/x/1473',
});
const checkjebonGone = aListing({ store: 'dirk', storeListingId: '999999', name: 'Oude Koek', priceCents: 150, sizeText: '300 g' });
const ahKattenvoer = aListing({ store: 'ah', storeListingId: 'wi1', name: 'Purina One Kattenvoer senior kip', priceCents: 699 });
const ahKoek = aListing({ store: 'ah', storeListingId: 'wi2', name: 'Oude Koek', priceCents: 199, sizeText: '300 g' });

type TestApp = ReturnType<typeof createTestApp>;
type Found = { id: number; productId: number; store: { code: string }; priceCents: number };

const search = async (api: TestApp, q: string): Promise<Found[]> =>
  (await api.get(`/api/search?q=${encodeURIComponent(q)}`)).body.results;

describe("A Catalogue refresh of Dirk's", () => {
  it("adds the products in Dirk's sitemap with their price, Pack size and link", async () => {
    const { connector } = fakeDirkRange();
    const api = createTestApp({ connectors: [connector] });

    const res = await api.refresh('dirk');

    expect(res.body).toEqual({ store: 'dirk', listings: 1, created: 1, updated: 0 });
    expect(await search(api, 'heineken krat')).toEqual([
      expect.objectContaining({
        store: { code: 'dirk', name: 'Dirk' },
        name: 'Heineken Pilsener Krat',
        priceCents: 1895,
        sizeText: '24 x 300 ml',
        packSize: { amount: 7200, unit: 'ml', text: '24 x 300 ml' },
        url: 'https://www.dirk.nl/boodschappen/x/x/x/6',
      }),
    ]);
  });

  it('checks a known Listing the sitemap leaves out by id, keeping its id, Product and Matches', async () => {
    const { connector } = fakeDirkRange();
    const api = createTestApp({ connectors: [connector], listings: [checkjebonKattenvoer, ahKattenvoer] });
    await api.refreshCatalogue();
    const at = async (code: string) => (await search(api, 'kattenvoer')).find((l) => l.store.code === code)!;
    await api.post('/api/matches/link', { listingId: (await at('ah')).id, otherListingId: (await at('dirk')).id });
    const linked = await at('dirk');

    const res = await api.refresh('dirk');

    expect(res.body).toEqual({ store: 'dirk', listings: 2, created: 1, updated: 1 });
    expect(await at('dirk')).toMatchObject({
      id: linked.id,
      productId: linked.productId,
      name: 'Purina One Kattenvoer senior kip & volkoren granen',
      priceCents: 619,
      sizeText: '800 g',
    });
    // The Household's link is still there: one Product at both Stores.
    const { products } = (await api.get('/api/search?q=kattenvoer')).body;
    expect(products).toHaveLength(1);
    expect(products[0].listings.map((l: { store: { code: string } }) => l.store.code).sort()).toEqual(['ah', 'dirk']);
  });

  it('offers a known Listing no longer at Dirk only when Dirk does not sell it by id either', async () => {
    const { connector } = fakeDirkRange();
    const api = createTestApp({ connectors: [connector], listings: [checkjebonKattenvoer, checkjebonGone, ahKoek] });
    await api.refreshCatalogue();
    const dirkId = async (q: string) => (await search(api, q)).find((l) => l.store.code === 'dirk')!.id;
    const ahId = (await search(api, 'oude koek')).find((l) => l.store.code === 'ah')!.id;
    await api.post('/api/matches/link', { listingId: ahId, otherListingId: await dirkId('oude koek') });
    await api.post('/api/list/items', { listingId: await dirkId('oude koek') });
    await api.post('/api/list/items', { listingId: await dirkId('kattenvoer') });
    const offeredAt = async () =>
      (await api.get('/api/list')).body.items.map((item: { comparison?: { best: { store: { code: string } } } }) => item.comparison?.best.store.code);
    expect(await offeredAt()).toEqual(['dirk', 'dirk']);

    api.clock.set('2026-12-19T02:00:00Z');
    await api.refresh('dirk');

    expect(await offeredAt()).toEqual(['ah', 'dirk']);
  });

  it('changes nothing when Dirk blocks a price request partway, and records a block', async () => {
    const { connector } = fakeDirkRange((request) =>
      request.productIds?.includes(1473) ? new Response('Access denied', { status: 403 }) : recordedDirkRange(request),
    );
    // 60 known Listings, so that 1473 is in the second price request.
    const others = Array.from({ length: 60 }, (_, i) => aListing({ store: 'dirk', storeListingId: `${2000 + i}`, name: `Koek ${i}` }));
    const api = createTestApp({ connectors: [connector], listings: [...others, checkjebonKattenvoer] });
    await api.refreshCatalogue();

    const res = await api.refresh('dirk');

    expect(res).toEqual({ status: 502, body: { error: 'Dirk gateway: HTTP 403', kind: 'blocked' } });
    expect(await search(api, 'heineken')).toEqual([]);
    expect(await search(api, 'kattenvoer')).toEqual([expect.objectContaining({ priceCents: 549 })]);
  });
});
