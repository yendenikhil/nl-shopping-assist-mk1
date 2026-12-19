import { describe, expect, it } from 'vitest';
import type { SourceListing } from '../../../src/price-sources/price-source.ts';
import { aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// A Jumbo refresh takes a quarter of an hour: the shopper searches and checks prices meanwhile.

const melk = aListing({ store: 'jumbo', storeListingId: '1PAK', name: 'Halfvolle melk', priceCents: 119, sizeText: '1 l' });
const rendang = aListing({ store: 'jumbo', storeListingId: '2PAK', name: 'Toko Lien Rendang', priceCents: 179, sizeText: '100 g' });

type TestApp = ReturnType<typeof createTestApp>;

const search = async (api: TestApp, q: string) => (await api.get(`/api/search?q=${encodeURIComponent(q)}`)).body.results;

/**
 * Jumbo's refresh, under way for a minute: `answer(range)` lets Jumbo answer it ten minutes on, and
 * gives the refresh's result.
 */
async function refreshUnderWay(api: TestApp, jumbo: FakeConnector) {
  let answer!: (range: SourceListing[]) => void;
  let asked!: () => void;
  const isAsked = new Promise<void>((resolve) => (asked = resolve));
  const answered = new Promise<SourceListing[]>((resolve) => (answer = resolve));
  jumbo.fetchRange = () => {
    asked();
    return answered;
  };
  const running = api.post('/api/catalogue/refresh/jumbo');
  await isAsked;
  api.clock.set(new Date(api.clock.now().getTime() + 60_000));
  return async (range: SourceListing[]) => {
    api.clock.set(new Date(api.clock.now().getTime() + 600_000));
    answer(range);
    return running;
  };
}

/** A Catalogue holding Jumbo's melk, a week after it was refreshed. */
async function aWeekOn(found: SourceListing[]) {
  const jumbo = new FakeConnector('jumbo', found).serveRange([melk]);
  const api = createTestApp({ connectors: [jumbo], listings: [melk] });
  await api.refreshCatalogue();
  api.clock.advanceDays(7);
  return { api, jumbo };
}

describe('While a Catalogue refresh runs', () => {
  it('a product found by live search is still sold when the refresh ends', async () => {
    const { api, jumbo } = await aWeekOn([rendang]);
    const finish = await refreshUnderWay(api, jumbo);
    const [found] = (await api.get('/api/list/autocomplete/jumbo?q=rendang')).body.candidates;
    await api.post('/api/list/items', { listingId: found.id });

    await finish([melk]);

    const [item] = (await api.get('/api/list')).body.items;
    expect(item.comparison?.best.store.code).toBe('jumbo');
  });

  it('a price fetched live meanwhile is not replaced by the older one the refresh brings', async () => {
    const { api, jumbo } = await aWeekOn([{ ...melk, priceCents: 99 }]);
    const finish = await refreshUnderWay(api, jumbo);
    const [{ id }] = await search(api, 'melk');
    await api.post('/api/listings/refresh', { listingIds: [id] });

    await finish([melk]);

    expect(await search(api, 'melk')).toEqual([
      expect.objectContaining({ priceCents: 99, liveAt: '2026-12-15T09:01:00.000Z' }),
    ]);
    expect((await api.get(`/api/listings/${id}/price-history`)).body.points.at(-1)).toEqual({ date: '2026-12-15', priceCents: 99 });
  });
});
