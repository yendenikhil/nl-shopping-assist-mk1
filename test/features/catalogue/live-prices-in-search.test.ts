import { describe, expect, it } from 'vitest';
import { aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// Search shows the Catalogue price until a Connector fetched the Listing live. The shopper can
// ask for live prices of what search shows.

const boterAh = aListing({ store: 'ah', storeListingId: 'wi60374', name: 'Campina Botergoud ongezouten roomboter', priceCents: 465, sizeText: '250 g' });
const boterDirk = aListing({ store: 'dirk', storeListingId: '18278', name: 'Campina Botergoud ongezouten', priceCents: 345, sizeText: '250 g' });

type Api = ReturnType<typeof createTestApp>;

async function anApp(ah: FakeConnector): Promise<Api> {
  const api = createTestApp({ listings: [boterAh, boterDirk], connectors: [ah], now: '2026-12-08T02:00:00Z' });
  await api.refreshCatalogue();
  api.clock.set('2026-12-08T09:00:00Z');
  return api;
}

async function searchAh(api: Api) {
  const { results } = (await api.get('/api/search?q=botergoud')).body;
  return (results as Array<{ id: number; store: { code: string }; priceCents: number; liveAt: string | null }>).find(
    (l) => l.store.code === 'ah',
  )!;
}

describe('Live prices in search', () => {
  it('search marks a catalogue price as not live', async () => {
    const api = await anApp(new FakeConnector('ah', [boterAh]));

    expect(await searchAh(api)).toMatchObject({ priceCents: 465, liveAt: null });
  });

  it('refreshes the Listings search shows, live, and search then shows the live price', async () => {
    const ah = new FakeConnector('ah', [{ ...boterAh, priceCents: 429 }]);
    const api = await anApp(ah);
    const { id } = await searchAh(api);

    const res = await api.post('/api/listings/refresh', { listingIds: [id] });

    expect(res.status).toBe(200);
    expect(ah.requestedRefs).toEqual([[{ store: 'ah', storeListingId: 'wi60374' }]]);
    expect(res.body.listings).toEqual([expect.objectContaining({ id, priceCents: 429, liveAt: '2026-12-08T09:00:00.000Z' })]);
    expect(await searchAh(api)).toMatchObject({ priceCents: 429, liveAt: '2026-12-08T09:00:00.000Z' });
  });

  it('answers 400 without listing ids', async () => {
    const api = await anApp(new FakeConnector('ah', [boterAh]));

    expect((await api.post('/api/listings/refresh', {})).status).toBe(400);
  });
});
