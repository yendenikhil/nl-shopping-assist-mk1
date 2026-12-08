import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const catalogue = [
  aListing({ store: 'dirk', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' }),
  aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' }),
];

/** A fresh app with the catalogue imported. */
async function aShopper() {
  const api = createTestApp({ listings: catalogue });
  await api.post('/api/catalogue/import');
  return api;
}

/** Picks a Product from search, the way a shopper does before adding it. */
async function pickFromSearch(api: Awaited<ReturnType<typeof aShopper>>, query: string): Promise<number> {
  const res = await api.get(`/api/search?q=${encodeURIComponent(query)}`);
  const [first] = res.body.results as Array<{ id: number }>;
  if (!first) throw new Error(`nothing found for ${query}`);
  return first.id;
}

describe('Running List', () => {
  it('starts empty', async () => {
    const api = await aShopper();
    const res = await api.get('/api/list');
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([]);
  });

  it('adds an Item for a Product picked from search, with a quantity', async () => {
    const api = await aShopper();
    const listingId = await pickFromSearch(api, 'botergoud');

    const added = await api.post('/api/list/items', { listingId, quantity: 2 });
    expect(added.status).toBe(201);

    const list = await api.get('/api/list');
    expect(list.body.items).toEqual([
      expect.objectContaining({
        id: added.body.id,
        kind: 'product',
        quantity: 2,
        product: expect.objectContaining({
          listingId,
          name: 'Campina Botergoud gezouten',
          sizeText: '250 g',
          store: { code: 'dirk', name: 'Dirk' },
        }),
      }),
    ]);
  });

  it('adds one of a Product when no quantity is given', async () => {
    const api = await aShopper();
    const added = await api.post('/api/list/items', { listingId: await pickFromSearch(api, 'halfvolle') });
    expect(added.body.quantity).toBe(1);
  });

  it('lists Items in the order they were added', async () => {
    const api = await aShopper();
    await api.post('/api/list/items', { listingId: await pickFromSearch(api, 'halfvolle') });
    api.clock.advanceDays(1);
    await api.post('/api/list/items', { listingId: await pickFromSearch(api, 'botergoud') });

    const list = await api.get('/api/list');
    expect(list.body.items.map((i: { product: { name: string } }) => i.product.name)).toEqual([
      'Campina Halfvolle melk',
      'Campina Botergoud gezouten',
    ]);
  });

  it('raises the quantity when a Product already on the List is added again', async () => {
    const api = await aShopper();
    const listingId = await pickFromSearch(api, 'botergoud');
    await api.post('/api/list/items', { listingId, quantity: 2 });
    await api.post('/api/list/items', { listingId, quantity: 1 });

    const list = await api.get('/api/list');
    expect(list.body.items).toEqual([expect.objectContaining({ quantity: 3 })]);
  });

  it("edits an Item's quantity", async () => {
    const api = await aShopper();
    const added = await api.post('/api/list/items', { listingId: await pickFromSearch(api, 'botergoud') });

    const edited = await api.patch(`/api/list/items/${added.body.id}`, { quantity: 4 });
    expect(edited.status).toBe(200);

    const list = await api.get('/api/list');
    expect(list.body.items).toEqual([expect.objectContaining({ id: added.body.id, quantity: 4 })]);
  });

  it('removes an Item from the List', async () => {
    const api = await aShopper();
    const butter = await api.post('/api/list/items', { listingId: await pickFromSearch(api, 'botergoud') });
    await api.post('/api/list/items', { listingId: await pickFromSearch(api, 'halfvolle') });

    const removed = await api.delete(`/api/list/items/${butter.body.id}`);
    expect(removed.status).toBe(204);

    const list = await api.get('/api/list');
    expect(list.body.items).toEqual([expect.objectContaining({ product: expect.objectContaining({ name: 'Campina Halfvolle melk' }) })]);
  });

  it('puts a removed Product back as a new Item when it is added again', async () => {
    const api = await aShopper();
    const listingId = await pickFromSearch(api, 'botergoud');
    const first = await api.post('/api/list/items', { listingId, quantity: 3 });
    await api.delete(`/api/list/items/${first.body.id}`);

    await api.post('/api/list/items', { listingId, quantity: 1 });
    const list = await api.get('/api/list');
    expect(list.body.items).toEqual([expect.objectContaining({ quantity: 1 })]);
  });

  it('is one List shared by everyone, with no login', async () => {
    const api = await aShopper();
    await api.post('/api/list/items', { listingId: await pickFromSearch(api, 'botergoud') });

    // A second phone: same server, no credentials, sees the same List.
    const res = await api.get('/api/list');
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
  });

  describe("swapping an Item's variant", () => {
    const variants = [
      aListing({ store: 'ah', storeListingId: 'hv-1l', name: 'Campina Halfvolle melk', sizeText: '1 l' }),
      aListing({ store: 'ah', storeListingId: 'hv-15l', name: 'Campina Halfvolle melk', sizeText: '1,5 l' }),
      aListing({ store: 'ah', storeListingId: 'bio-1l', name: 'Campina Biologische halfvolle melk', sizeText: '1 l' }),
    ];

    async function withVariants() {
      const api = createTestApp({ listings: variants });
      await api.post('/api/catalogue/import');
      const results = (await api.get('/api/search?q=halfvolle%20melk')).body.results as Array<{
        id: number;
        name: string;
        sizeText: string;
      }>;
      const id = (name: string, sizeText: string) => results.find((l) => l.name === name && l.sizeText === sizeText)!.id;
      return {
        api,
        oneLitre: id('Campina Halfvolle melk', '1 l'),
        oneAndAHalf: id('Campina Halfvolle melk', '1,5 l'),
        bio: id('Campina Biologische halfvolle melk', '1 l'),
      };
    }

    it('swaps the Product for another variant, keeping the quantity', async () => {
      const { api, oneLitre, bio } = await withVariants();
      const added = await api.post('/api/list/items', { listingId: oneLitre, quantity: 3 });

      const swapped = await api.put(`/api/list/items/${added.body.id}/product`, { listingId: bio });
      expect(swapped.status).toBe(200);

      const list = await api.get('/api/list');
      expect(list.body.items).toEqual([
        expect.objectContaining({
          id: added.body.id,
          quantity: 3,
          product: expect.objectContaining({ listingId: bio, name: 'Campina Biologische halfvolle melk' }),
        }),
      ]);
    });

    it('swaps to a different Pack size', async () => {
      const { api, oneLitre, oneAndAHalf } = await withVariants();
      const added = await api.post('/api/list/items', { listingId: oneLitre, quantity: 2 });

      await api.put(`/api/list/items/${added.body.id}/product`, { listingId: oneAndAHalf });

      const list = await api.get('/api/list');
      expect(list.body.items).toEqual([
        expect.objectContaining({
          quantity: 2,
          product: expect.objectContaining({ sizeText: '1,5 l', packSize: expect.objectContaining({ amount: 1500, unit: 'ml' }) }),
        }),
      ]);
    });

    it('combines with the Item already on the List for that variant', async () => {
      const { api, oneLitre, bio } = await withVariants();
      const plain = await api.post('/api/list/items', { listingId: oneLitre, quantity: 2 });
      await api.post('/api/list/items', { listingId: bio, quantity: 1 });

      const swapped = await api.put(`/api/list/items/${plain.body.id}/product`, { listingId: bio });
      expect(swapped.status).toBe(200);

      const list = await api.get('/api/list');
      expect(list.body.items).toEqual([
        expect.objectContaining({ quantity: 3, product: expect.objectContaining({ listingId: bio }) }),
      ]);
    });

    it('refuses a Product that is not in the catalogue, or an Item not on the List', async () => {
      const { api, oneLitre, bio } = await withVariants();
      const added = await api.post('/api/list/items', { listingId: oneLitre });

      expect((await api.put(`/api/list/items/${added.body.id}/product`, { listingId: 999999 })).status).toBe(400);
      expect((await api.put(`/api/list/items/${added.body.id}/product`, {})).status).toBe(400);
      expect((await api.put('/api/list/items/424242/product', { listingId: bio })).status).toBe(404);
      expect((await api.get('/api/list')).body.items).toEqual([
        expect.objectContaining({ product: expect.objectContaining({ listingId: oneLitre }) }),
      ]);
    });
  });

  describe('refuses', () => {
    it('a Product that is not in the catalogue', async () => {
      const api = await aShopper();
      const res = await api.post('/api/list/items', { listingId: 999999, quantity: 1 });
      expect(res.status).toBe(400);
      expect((await api.get('/api/list')).body.items).toEqual([]);
    });

    it.each([0, -1, 1.5, 100, '2'])('a quantity of %j', async (quantity) => {
      const api = await aShopper();
      const listingId = await pickFromSearch(api, 'botergoud');
      expect((await api.post('/api/list/items', { listingId, quantity })).status).toBe(400);

      const added = await api.post('/api/list/items', { listingId, quantity: 2 });
      expect((await api.patch(`/api/list/items/${added.body.id}`, { quantity })).status).toBe(400);
      expect((await api.get('/api/list')).body.items).toEqual([expect.objectContaining({ quantity: 2 })]);
    });

    it('editing or removing an Item that is not on the List', async () => {
      const api = await aShopper();
      const added = await api.post('/api/list/items', { listingId: await pickFromSearch(api, 'botergoud') });
      await api.delete(`/api/list/items/${added.body.id}`);

      expect((await api.patch(`/api/list/items/${added.body.id}`, { quantity: 2 })).status).toBe(404);
      expect((await api.delete(`/api/list/items/${added.body.id}`)).status).toBe(404);
      expect((await api.delete('/api/list/items/nope')).status).toBe(404);
    });
  });
});
