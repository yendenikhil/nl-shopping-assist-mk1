import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const catalogue = [
  aListing({ store: 'ah', name: 'AH Biologisch Halfvolle melk', priceCents: 135, sizeText: '1 l' }),
  aListing({ store: 'jumbo', name: "Jumbo's roodmerk filterkoffie 500 g", priceCents: 529 }),
  aListing({ store: 'dirk', name: '1 de Beste Halfvolle melk', priceCents: 99, sizeText: '1 l' }),
  aListing({ store: 'lidl', name: 'Verse halfvolle melk', priceCents: 109, sizeText: '1 l' }),
  aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' }),
];

async function aShopper() {
  const api = createTestApp({ listings: catalogue });
  await api.post('/api/catalogue/import');
  return api;
}

async function pickFromSearch(api: Awaited<ReturnType<typeof aShopper>>, query: string): Promise<number> {
  const res = await api.get(`/api/search?q=${encodeURIComponent(query)}`);
  const [first] = res.body.results as Array<{ id: number }>;
  if (!first) throw new Error(`nothing found for ${query}`);
  return first.id;
}

describe('Store brand items', () => {
  it('adds a Store brand item pinned to its Store', async () => {
    const api = await aShopper();
    const listingId = await pickFromSearch(api, 'ah biologisch halfvolle');

    const added = await api.post('/api/list/items', { listingId, quantity: 2 });
    expect(added.status).toBe(201);

    const list = await api.get('/api/list');
    expect(list.body.items).toEqual([
      expect.objectContaining({
        id: added.body.id,
        kind: 'store_brand',
        store: { code: 'ah', name: 'AH' },
        quantity: 2,
        listing: expect.objectContaining({ listingId, name: 'AH Biologisch Halfvolle melk', sizeText: '1 l' }),
      }),
    ]);
  });

  it.each([
    ['jumbo', 'roodmerk'],
    ['dirk', '1 de beste'],
  ])("recognises %s's own label as a Store brand item", async (store, query) => {
    const api = await aShopper();
    const added = await api.post('/api/list/items', { listingId: await pickFromSearch(api, query) });
    expect(added.body).toEqual(expect.objectContaining({ kind: 'store_brand', store: expect.objectContaining({ code: store }) }));
  });

  it('keeps a branded Product a Product', async () => {
    const api = await aShopper();
    const added = await api.post('/api/list/items', { listingId: await pickFromSearch(api, 'campina') });
    expect(added.body.kind).toBe('product');
  });

  it("lets the shopper mark an own label with no brand in its name (Lidl's) as a Store brand item", async () => {
    const api = await aShopper();
    const listingId = await pickFromSearch(api, 'verse halfvolle');

    const added = await api.post('/api/list/items', { listingId, kind: 'store_brand' });
    expect(added.status).toBe(201);
    expect(added.body).toEqual(expect.objectContaining({ kind: 'store_brand', store: { code: 'lidl', name: 'Lidl' } }));
  });

  it('raises the quantity when the same Store brand item is added again', async () => {
    const api = await aShopper();
    const listingId = await pickFromSearch(api, 'ah biologisch halfvolle');
    await api.post('/api/list/items', { listingId, quantity: 2 });
    await api.post('/api/list/items', { listingId, quantity: 1 });

    const list = await api.get('/api/list');
    expect(list.body.items).toEqual([expect.objectContaining({ kind: 'store_brand', quantity: 3 })]);
  });

  it('edits and removes a Store brand item like any Item', async () => {
    const api = await aShopper();
    const added = await api.post('/api/list/items', { listingId: await pickFromSearch(api, 'ah biologisch halfvolle') });

    expect((await api.patch(`/api/list/items/${added.body.id}`, { quantity: 5 })).body.quantity).toBe(5);
    expect((await api.delete(`/api/list/items/${added.body.id}`)).status).toBe(204);
    expect((await api.get('/api/list')).body.items).toEqual([]);
  });

  it('becomes a Store brand item when a Product is swapped to its Store brand variant', async () => {
    const api = await aShopper();
    const added = await api.post('/api/list/items', { listingId: await pickFromSearch(api, 'campina') });

    const swapped = await api.put(`/api/list/items/${added.body.id}/product`, {
      listingId: await pickFromSearch(api, 'ah biologisch halfvolle'),
    });
    expect(swapped.body).toEqual(expect.objectContaining({ kind: 'store_brand', store: { code: 'ah', name: 'AH' } }));
  });

  it('becomes a Product when a Store brand item is swapped to a branded variant at another Store', async () => {
    const api = await aShopper();
    const added = await api.post('/api/list/items', { listingId: await pickFromSearch(api, 'verse halfvolle'), kind: 'store_brand' });

    const swapped = await api.put(`/api/list/items/${added.body.id}/product`, { listingId: await pickFromSearch(api, 'campina') });
    expect(swapped.body).toEqual(expect.objectContaining({ kind: 'product', fallback: null }));
  });

  describe('refuses', () => {
    it('a Store brand Listing as a compared Product', async () => {
      const api = await aShopper();
      const listingId = await pickFromSearch(api, 'ah biologisch halfvolle');
      expect((await api.post('/api/list/items', { listingId, kind: 'product' })).status).toBe(400);
      expect((await api.get('/api/list')).body.items).toEqual([]);
    });

    it('an unknown kind of Item', async () => {
      const api = await aShopper();
      const listingId = await pickFromSearch(api, 'campina');
      expect((await api.post('/api/list/items', { listingId, kind: 'basket' })).status).toBe(400);
    });
  });
});
