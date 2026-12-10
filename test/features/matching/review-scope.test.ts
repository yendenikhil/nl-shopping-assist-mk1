import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// Review asks only about the Products the shopper uses (#43): on the List or bought.
// Search shows the pending Matches of what it finds.

const pinda350 = aListing({ store: 'jumbo', storeListingId: 'j-350', name: 'Calvé Pindakaas 350 g', sizeText: '350 g' });
const pinda650 = aListing({ store: 'dirk', storeListingId: 'd-650', name: 'Calvé Pindakaas', sizeText: '650 g' });
const hagel400 = aListing({ store: 'ah', storeListingId: 'a-400', name: 'De Ruijter Hagelslag puur', sizeText: '400 g' });
const hagel600 = aListing({ store: 'dirk', storeListingId: 'd-600', name: 'De Ruijter Hagelslag puur', sizeText: '600 g' });

type Api = ReturnType<typeof createTestApp>;

async function anApp(): Promise<Api> {
  const api = createTestApp({ listings: [pinda350, pinda650, hagel400, hagel600] });
  await api.post('/api/catalogue/import');
  return api;
}

async function idOf(api: Api, query: string, store: string): Promise<number> {
  const { results } = (await api.get(`/api/search?q=${encodeURIComponent(query)}`)).body;
  return (results as Array<{ id: number; store: { code: string } }>).find((l) => l.store.code === store)!.id;
}

const names = (body: { matches: Array<{ listing: { name: string } }> }) => body.matches.map((m) => m.listing.name);

describe('Review scope: the Products the shopper uses', () => {
  it('asks nothing while nothing is on the List or bought', async () => {
    const api = await anApp();

    expect((await api.get('/api/matches/review')).body.total).toBe(2);
    expect((await api.get('/api/matches/review?scope=mine')).body).toMatchObject({ total: 0, matches: [] });
  });

  it('asks about a Product on the List', async () => {
    const api = await anApp();
    await api.post('/api/list/items', { listingId: await idOf(api, 'pindakaas', 'jumbo') });

    const res = await api.get('/api/matches/review?scope=mine');

    expect(res.body.total).toBe(1);
    expect(names(res.body)[0]).toMatch(/Pindakaas/);
  });

  it('asks about a Product that was bought, after it left the List', async () => {
    const api = await anApp();
    const itemId = (await api.post('/api/list/items', { listingId: await idOf(api, 'hagelslag', 'ah') })).body.id;
    const draft = await api.post('/api/trips');
    await api.post(`/api/trips/${draft.body.id}/confirm`);
    await api.patch(`/api/trips/${draft.body.id}/items/${itemId}`, { ticked: true });
    await api.post(`/api/trips/${draft.body.id}/close`);

    const res = await api.get('/api/matches/review?scope=mine');

    expect(res.body.total).toBe(1);
    expect(names(res.body)[0]).toMatch(/Hagelslag/);
  });

  it('asks about a Product ticked on the open Trip and then taken off the List', async () => {
    const api = await anApp();
    const itemId = (await api.post('/api/list/items', { listingId: await idOf(api, 'hagelslag', 'ah') })).body.id;
    const draft = await api.post('/api/trips');
    await api.post(`/api/trips/${draft.body.id}/confirm`);
    await api.patch(`/api/trips/${draft.body.id}/items/${itemId}`, { ticked: true });
    expect((await api.delete(`/api/list/items/${itemId}`)).status).toBe(204);

    const res = await api.get('/api/matches/review?scope=mine');

    expect(res.body.total).toBe(1);
    expect(names(res.body)[0]).toMatch(/Hagelslag/);
  });

  it('search returns the pending Matches of the Listings it shows', async () => {
    const api = await anApp();

    const res = await api.get('/api/search?q=pindakaas');

    expect(res.body.matches).toEqual([
      expect.objectContaining({
        id: expect.any(Number),
        listing: expect.objectContaining({ name: expect.stringMatching(/Pindakaas/) }),
        candidate: expect.objectContaining({ listings: [expect.objectContaining({ name: expect.stringMatching(/Pindakaas/) })] }),
      }),
    ]);
  });
});
