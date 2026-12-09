import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// The Linked tab: Products sold at 2+ Stores that are on the List or bought before, automatic
// links included. "Not the same" separates a Listing and Matching never links it back.

const ah = aListing({ store: 'ah', storeListingId: 'wi60374', name: 'Campina Botergoud ongezouten roomboter', priceCents: 465, sizeText: '250 g' });
const jumbo = aListing({ store: 'jumbo', storeListingId: 'j1', name: 'Campina Botergoud Ongezouten Roomboter 250 g', priceCents: 339, sizeText: '250 g' });
const hagelAh = aListing({ store: 'ah', storeListingId: 'a-h', name: 'De Ruijter Hagelslag puur', sizeText: '400 g' });
const hagelDirk = aListing({ store: 'dirk', storeListingId: 'd-h', name: 'De Ruijter Hagelslag puur', sizeText: '400 g' });

type Api = ReturnType<typeof createTestApp>;

async function anApp(): Promise<Api> {
  const api = createTestApp({ listings: [ah, jumbo, hagelAh, hagelDirk] });
  await api.post('/api/catalogue/import');
  return api;
}

async function idOf(api: Api, query: string, store: string): Promise<number> {
  const { results } = (await api.get(`/api/search?q=${encodeURIComponent(query)}`)).body;
  return (results as Array<{ id: number; store: { code: string } }>).find((l) => l.store.code === store)!.id;
}

async function buy(api: Api, listingId: number): Promise<void> {
  const itemId = (await api.post('/api/list/items', { listingId })).body.id;
  const trip = (await api.post('/api/trips')).body;
  await api.post(`/api/trips/${trip.id}/confirm`);
  await api.patch(`/api/trips/${trip.id}/items/${itemId}`, { ticked: true });
  await api.post(`/api/trips/${trip.id}/close`);
  await api.delete(`/api/list/items/${itemId}`);
}

const stores = (body: { products: Array<{ listings: Array<{ store: { code: string } }> }> }) =>
  body.products.map((p) => p.listings.map((l) => l.store.code).sort());

describe('Linked tab data', () => {
  it('is empty while nothing linked is on the List or bought', async () => {
    const api = await anApp();

    expect((await api.get('/api/matches/linked')).body).toEqual({ products: [] });
  });

  it('shows an automatically linked Product on the List, with every Listing, link and price', async () => {
    const api = await anApp();
    await api.post('/api/list/items', { listingId: await idOf(api, 'botergoud', 'ah') });

    const { products } = (await api.get('/api/matches/linked')).body;

    expect(stores({ products })).toEqual([['ah', 'jumbo']]);
    expect(products[0].listings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ priceCents: 339, url: expect.any(String), store: expect.objectContaining({ code: 'jumbo' }) }),
        expect.objectContaining({ priceCents: 465, url: expect.any(String), store: expect.objectContaining({ code: 'ah' }) }),
      ]),
    );
  });

  it('shows a confirmed link', async () => {
    const api = createTestApp({
      listings: [
        aListing({ store: 'ah', storeListingId: 'a1', name: 'Calvé Pindakaas', sizeText: '350 g' }),
        aListing({ store: 'jumbo', storeListingId: 'j1', name: 'Calvé Pindakaas', sizeText: '650 g' }),
      ],
    });
    await api.post('/api/catalogue/import');
    const a = await idOf(api, 'pindakaas', 'ah');
    const j = await idOf(api, 'pindakaas', 'jumbo');
    await api.post('/api/matches/link', { listingId: a, otherListingId: j });
    await api.post('/api/list/items', { listingId: a });

    expect(stores((await api.get('/api/matches/linked')).body)).toEqual([['ah', 'jumbo']]);
  });

  it('shows a Product bought before, though it left the List', async () => {
    const api = await anApp();
    await buy(api, await idOf(api, 'hagelslag', 'dirk'));

    expect(stores((await api.get('/api/matches/linked')).body)).toEqual([['ah', 'dirk']]);
  });

  it('leaves out linked Products that are not on the List and were never bought', async () => {
    const api = await anApp();
    await api.post('/api/list/items', { listingId: await idOf(api, 'botergoud', 'ah') });

    expect(stores((await api.get('/api/matches/linked')).body)).toEqual([['ah', 'jumbo']]);
  });
});

describe('Not the same', () => {
  it('separates the Listing into a Product of its own', async () => {
    const api = await anApp();
    await api.post('/api/list/items', { listingId: await idOf(api, 'botergoud', 'ah') });
    const jumboId = await idOf(api, 'botergoud', 'jumbo');

    const res = await api.post('/api/matches/unlink', { listingId: jumboId });

    expect(res.status).toBe(200);
    expect((await api.get('/api/matches/linked')).body).toEqual({ products: [] });
    const search = (await api.get('/api/search?q=botergoud')).body;
    expect(stores(search)).toEqual(expect.arrayContaining([['ah'], ['jumbo']]));
  });

  it('is never linked again by the next import', async () => {
    const api = await anApp();
    await api.post('/api/list/items', { listingId: await idOf(api, 'botergoud', 'ah') });
    await api.post('/api/matches/unlink', { listingId: await idOf(api, 'botergoud', 'jumbo') });

    api.clock.advanceDays(1);
    await api.post('/api/catalogue/import');

    expect((await api.get('/api/matches/linked')).body).toEqual({ products: [] });
    expect((await api.get('/api/matches/review')).body.total).toBe(0);
  });

  it('works on the first Listing of a Product too', async () => {
    const api = await anApp();
    const first = await idOf(api, 'botergoud', 'ah');
    await api.post('/api/list/items', { listingId: first });

    await api.post('/api/matches/unlink', { listingId: first });

    expect((await api.get('/api/matches/linked')).body).toEqual({ products: [] });
    api.clock.advanceDays(1);
    await api.post('/api/catalogue/import');
    expect((await api.get('/api/matches/linked')).body).toEqual({ products: [] });
  });

  it('keeps the Item on the List with its Product', async () => {
    const api = await anApp();
    await api.post('/api/list/items', { listingId: await idOf(api, 'botergoud', 'ah') });

    await api.post('/api/matches/unlink', { listingId: await idOf(api, 'botergoud', 'jumbo') });

    expect((await api.get('/api/list')).body.items).toHaveLength(1);
  });

  it('is 409 for a Listing that is alone on its Product, 404 for an unknown one', async () => {
    const api = await anApp();
    await api.post('/api/matches/unlink', { listingId: await idOf(api, 'botergoud', 'jumbo') });

    expect((await api.post('/api/matches/unlink', { listingId: await idOf(api, 'botergoud', 'jumbo') })).status).toBe(409);
    expect((await api.post('/api/matches/unlink', { listingId: 99999 })).status).toBe(404);
    expect((await api.post('/api/matches/unlink', {})).status).toBe(400);
  });
});
