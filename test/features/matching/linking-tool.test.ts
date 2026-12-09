import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// One linking tool (#61): the List's add-search and the Search tab both show every result with its
// Store link, and tick-two-and-press calls POST /api/matches/link. "+ same item" on a List Item
// offers only Listings at other Stores that are not linked to it yet.

const ahPizza = aListing({ store: 'ah', storeListingId: 'ah-p', name: 'Crosta e Mollica pizza margherita', priceCents: 449, sizeText: '350 g' });
const jumboPizza = aListing({ store: 'jumbo', storeListingId: 'j-p', name: 'Pizza Crosta Mollica margherita', priceCents: 399, sizeText: '340 g' });
const dirkPizza = aListing({ store: 'dirk', storeListingId: 'd-p', name: 'Crosta Mollica pizza quattro formaggi', priceCents: 379, sizeText: '320 g' });
const ahMilk = aListing({ store: 'ah', storeListingId: 'ah-m', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' });
const jumboMilk = aListing({ store: 'jumbo', storeListingId: 'j-m', name: 'Melkan Halfvolle melk', priceCents: 99, sizeText: '1 l' });
const ahOwn = aListing({ store: 'ah', storeListingId: 'ah-own', name: 'AH Biologisch Halfvolle melk', priceCents: 135, sizeText: '1 l' });

type Api = ReturnType<typeof createTestApp>;
type Listing = { id: number; name: string; url: string; store: { code: string } };
type Candidate = Listing & { listings: Listing[] };

async function anApp(): Promise<Api> {
  const api = createTestApp({ listings: [ahPizza, jumboPizza, dirkPizza, ahMilk, jumboMilk, ahOwn] });
  await api.post('/api/catalogue/import');
  return api;
}

/** The add-search results of the List page: candidate Products, each with its Listings. */
async function results(api: Api, q: string): Promise<Listing[]> {
  const { candidates } = (await api.get(`/api/list/autocomplete?q=${encodeURIComponent(q)}`)).body as { candidates: Candidate[] };
  return candidates.flatMap((c) => c.listings);
}

async function listingAt(api: Api, q: string, store: string, name?: string): Promise<Listing> {
  const found = (await results(api, q)).find((l) => l.store.code === store && (!name || l.name === name));
  if (!found) throw new Error(`no ${store} result for ${q}`);
  return found;
}

describe('Linking from the List page (#61)', () => {
  it('"crosta mollica marg": the AH and Jumbo results have Store links and link into one Product', async () => {
    const api = await anApp();
    const ah = await listingAt(api, 'crosta mollica marg', 'ah');
    const jumbo = await listingAt(api, 'crosta mollica marg', 'jumbo');
    const before = (await api.get('/api/list/autocomplete?q=crosta%20mollica%20marg')).body.candidates as Candidate[];
    expect(before.find((c) => c.listings.some((l) => l.id === ah.id))!.listings.map((l) => l.store.code)).toEqual(['ah']); // not linked yet
    expect(ah.url).toMatch(/^https?:\/\//);
    expect(jumbo.url).toMatch(/^https?:\/\//);

    const link = await api.post('/api/matches/link', { listingId: ah.id, otherListingId: jumbo.id });

    expect(link.status).toBe(200);
    const { candidates } = (await api.get('/api/list/autocomplete?q=crosta%20mollica%20marg')).body as { candidates: Candidate[] };
    const linked = candidates.find((c) => c.listings.some((l) => l.id === ah.id))!;
    expect(linked.listings.map((l) => l.store.code).sort()).toEqual(expect.arrayContaining(['ah', 'jumbo']));
  });

  it('refuses two Listings of one Store, naming the Store', async () => {
    const api = await anApp();
    const res = await api.post('/api/matches/link', {
      listingId: (await listingAt(api, 'halfvolle melk', 'ah', 'Campina Halfvolle melk')).id,
      otherListingId: (await listingAt(api, 'crosta mollica', 'ah')).id,
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/AH/);
  });

  it('refuses a Store brand item with a clear message', async () => {
    const api = await anApp();
    const res = await api.post('/api/matches/link', {
      listingId: (await listingAt(api, 'halfvolle melk', 'ah', 'AH Biologisch Halfvolle melk')).id,
      otherListingId: (await listingAt(api, 'halfvolle melk', 'jumbo')).id,
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Store brand/);
  });

  it('linking never changes the other Items on the List', async () => {
    const api = await anApp();
    const pizzaAh = await listingAt(api, 'crosta mollica', 'ah');
    const pizzaJumbo = await listingAt(api, 'crosta mollica', 'jumbo');
    const milkAh = await listingAt(api, 'halfvolle melk', 'ah', 'Campina Halfvolle melk');
    const milkJumbo = await listingAt(api, 'halfvolle melk', 'jumbo');
    await api.post('/api/list/items', { listingId: milkAh.id });
    await api.post('/api/list/items', { listingId: pizzaJumbo.id });

    await api.post('/api/matches/link', { listingId: pizzaAh.id, otherListingId: pizzaJumbo.id });

    const items = (await api.get('/api/list')).body.items as Array<{ product: { listingId: number } }>;
    expect(items.map((i) => i.product.listingId)).toEqual([milkAh.id, pizzaJumbo.id]);
    const { candidates } = (await api.get('/api/list/autocomplete?q=campina')).body as { candidates: Candidate[] };
    expect(candidates.flatMap((c) => c.listings.map((l) => l.id))).not.toContain(milkJumbo.id);
  });
});

describe('"+ same item" on a List Item (#61)', () => {
  it('offers only Listings at other Stores that are not linked to the Item yet', async () => {
    const api = await anApp();
    const ah = await listingAt(api, 'crosta mollica', 'ah');
    const jumbo = await listingAt(api, 'crosta mollica', 'jumbo');
    const item = (await api.post('/api/list/items', { listingId: ah.id })).body;
    await api.post('/api/matches/link', { listingId: ah.id, otherListingId: jumbo.id });

    const res = await api.get(`/api/list/items/${item.id}/same-item-candidates?q=crosta%20mollica`);

    expect(res.status).toBe(200);
    expect(res.body.candidates.map((l: Listing) => l.store.code)).toEqual(['dirk']);
    expect(res.body.candidates[0].url).toMatch(/^https?:\/\//);
  });

  it("leaves out Listings at the Item's own Store", async () => {
    const api = await anApp();
    const ah = await listingAt(api, 'halfvolle melk', 'ah', 'Campina Halfvolle melk');
    const item = (await api.post('/api/list/items', { listingId: ah.id })).body;

    const res = await api.get(`/api/list/items/${item.id}/same-item-candidates?q=halfvolle%20melk`);

    expect(res.body.candidates.map((l: Listing) => l.name)).toEqual(['Melkan Halfvolle melk']);
  });

  it('answers 404 for an unknown Item', async () => {
    const api = await anApp();
    expect((await api.get('/api/list/items/999/same-item-candidates?q=melk')).status).toBe(404);
  });
});
