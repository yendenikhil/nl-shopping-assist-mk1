import { describe, expect, it } from 'vitest';
import { aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// Search shows the catalogue price until a Connector fetched the Listing live. The shopper can
// ask for live prices of what search shows, and a later Baseline import does not overwrite a
// price fetched live within the day.

const boterAh = aListing({ store: 'ah', storeListingId: 'wi60374', name: 'Campina Botergoud ongezouten roomboter', priceCents: 465, sizeText: '250 g' });
const boterDirk = aListing({ store: 'dirk', storeListingId: '18278', name: 'Campina Botergoud ongezouten', priceCents: 345, sizeText: '250 g' });

type Api = ReturnType<typeof createTestApp>;

async function anApp(ah: FakeConnector): Promise<Api> {
  const api = createTestApp({ listings: [boterAh, boterDirk], connectors: [ah] });
  await api.post('/api/catalogue/import');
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

  it('a Baseline import within a day of a live fetch keeps the live price', async () => {
    const ah = new FakeConnector('ah', [{ ...boterAh, priceCents: 429 }]);
    const api = await anApp(ah);
    const { id } = await searchAh(api);
    await api.post('/api/listings/refresh', { listingIds: [id] });

    api.clock.set(new Date('2026-12-08T21:00:00Z'));
    await api.post('/api/catalogue/import');
    expect(await searchAh(api)).toMatchObject({ priceCents: 429, liveAt: '2026-12-08T09:00:00.000Z' });

    api.clock.set(new Date('2026-12-10T09:00:00Z'));
    await api.post('/api/catalogue/import');
    expect(await searchAh(api)).toMatchObject({ priceCents: 465, liveAt: null });
  });

  it('answers 400 without listing ids', async () => {
    const api = await anApp(new FakeConnector('ah', [boterAh]));

    expect((await api.post('/api/listings/refresh', {})).status).toBe(400);
  });
});
