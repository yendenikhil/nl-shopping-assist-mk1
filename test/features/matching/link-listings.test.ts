import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// "Same item": from search, the shopper links two Stores' Listings into one Product, instead of
// waiting for the Match review queue to ask.

const ahUnsalted = aListing({ store: 'ah', storeListingId: 'wi60374', name: 'Campina Botergoud ongezouten roomboter', priceCents: 465, sizeText: '250 g' });
const jumboUnsalted = aListing({ store: 'jumbo', storeListingId: 'j1', name: 'Campina Botergoud Ongezouten Roomboter 250 g', priceCents: 339, sizeText: '250 g' });
const dirkUnsalted = aListing({ store: 'dirk', storeListingId: '18278', name: 'Campina Botergoud ongezouten', priceCents: 345, sizeText: '250 g' });
const dirkSalted = aListing({ store: 'dirk', storeListingId: '18279', name: 'Campina Botergoud gezouten', priceCents: 345, sizeText: '250 g' });

type Api = ReturnType<typeof createTestApp>;

async function anApp(): Promise<Api> {
  const api = createTestApp({ listings: [ahUnsalted, jumboUnsalted, dirkUnsalted, dirkSalted] });
  await api.post('/api/catalogue/import');
  return api;
}

async function idOf(api: Api, store: string, name: string): Promise<number> {
  const { results } = (await api.get(`/api/search?q=${encodeURIComponent('botergoud')}`)).body;
  const found = (results as Array<{ id: number; name: string; store: { code: string } }>).find(
    (l) => l.store.code === store && l.name === name,
  );
  if (!found) throw new Error(`no ${store} ${name}`);
  return found.id;
}

function groups(body: { products: Array<{ listings: Array<{ store: { code: string } }> }> }): string[][] {
  return body.products.map((p) => p.listings.map((l) => l.store.code).sort());
}

describe('Linking two Listings as the same Product', () => {
  it('merges the two Products, so search and Validation see one Product at every Store', async () => {
    const api = await anApp();
    const dirk = await idOf(api, 'dirk', dirkUnsalted.name);
    const ah = await idOf(api, 'ah', ahUnsalted.name);

    const res = await api.post('/api/matches/link', { listingId: dirk, otherListingId: ah });

    expect(res.status).toBe(200);
    expect(res.body.listings.map((l: { store: { code: string } }) => l.store.code).sort()).toEqual(['ah', 'dirk', 'jumbo']);
    const search = await api.get('/api/search?q=botergoud%20ongezouten');
    expect(groups(search.body)).toContainEqual(['ah', 'dirk', 'jumbo']);
  });

  it('stays linked after the next import', async () => {
    const api = await anApp();
    await api.post('/api/matches/link', {
      listingId: await idOf(api, 'dirk', dirkUnsalted.name),
      otherListingId: await idOf(api, 'ah', ahUnsalted.name),
    });

    api.clock.advanceDays(1);
    await api.post('/api/catalogue/import');

    expect(groups((await api.get('/api/search?q=botergoud%20ongezouten')).body)).toContainEqual(['ah', 'dirk', 'jumbo']);
  });

  it('refuses two Listings of the same Store: a Product has one Listing per Store', async () => {
    const api = await anApp();

    const res = await api.post('/api/matches/link', {
      listingId: await idOf(api, 'dirk', dirkUnsalted.name),
      otherListingId: await idOf(api, 'dirk', dirkSalted.name),
    });

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Dirk/);
  });

  it('answers 404 for an unknown Listing and 400 without two ids', async () => {
    const api = await anApp();
    const dirk = await idOf(api, 'dirk', dirkUnsalted.name);

    expect((await api.post('/api/matches/link', { listingId: dirk, otherListingId: 999999 })).status).toBe(404);
    expect((await api.post('/api/matches/link', { listingId: dirk })).status).toBe(400);
  });

  it('the review queue can be limited to the Products on the List', async () => {
    const api = await anApp();
    const all = await api.get('/api/matches/review');
    expect(all.body.total).toBeGreaterThan(0);

    const onList = await api.get('/api/matches/review?scope=list');

    expect(onList.status).toBe(200);
    expect(onList.body).toMatchObject({ total: 0, matches: [] });
  });
});
