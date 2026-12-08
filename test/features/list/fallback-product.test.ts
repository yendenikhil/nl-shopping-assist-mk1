import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const catalogue = [
  aListing({ store: 'jumbo', name: 'Campina Langlekker Volle Melk 1,5 L', priceCents: 219 }),
  aListing({ store: 'jumbo', name: 'Campina Langlekker Halfvolle Melk 1 L', priceCents: 159 }),
  aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' }),
  aListing({ store: 'ah', name: 'AH Biologisch Halfvolle melk', priceCents: 135, sizeText: '1 l' }),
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

/** The shopper's first choice on the List: Campina Langlekker volle melk 1,5 L. */
async function aListWithLanglekker(api: Awaited<ReturnType<typeof aShopper>>) {
  const added = await api.post('/api/list/items', { listingId: await pickFromSearch(api, 'langlekker volle') });
  return added.body.id as number;
}

describe('Fallback Product', () => {
  it('an Item has no fallback Product until one is set', async () => {
    const api = await aShopper();
    await aListWithLanglekker(api);
    expect((await api.get('/api/list')).body.items).toEqual([expect.objectContaining({ fallback: null })]);
  });

  it('sets a fallback Product on an Item', async () => {
    const api = await aShopper();
    const itemId = await aListWithLanglekker(api);
    const fallbackId = await pickFromSearch(api, 'langlekker halfvolle');

    const res = await api.patch(`/api/list/items/${itemId}`, { fallbackListingId: fallbackId });
    expect(res.status).toBe(200);

    expect((await api.get('/api/list')).body.items).toEqual([
      expect.objectContaining({
        id: itemId,
        quantity: 1,
        product: expect.objectContaining({ name: 'Campina Langlekker Volle Melk 1,5 L' }),
        fallback: expect.objectContaining({ listingId: fallbackId, name: 'Campina Langlekker Halfvolle Melk 1 L' }),
      }),
    ]);
  });

  it('changes the fallback Product', async () => {
    const api = await aShopper();
    const itemId = await aListWithLanglekker(api);
    await api.patch(`/api/list/items/${itemId}`, { fallbackListingId: await pickFromSearch(api, 'langlekker halfvolle') });

    const campinaAtAh = await pickFromSearch(api, 'campina halfvolle melk');
    await api.patch(`/api/list/items/${itemId}`, { fallbackListingId: campinaAtAh });

    expect((await api.get('/api/list')).body.items).toEqual([
      expect.objectContaining({ fallback: expect.objectContaining({ listingId: campinaAtAh, store: { code: 'ah', name: 'AH' } }) }),
    ]);
  });

  it('clears the fallback Product', async () => {
    const api = await aShopper();
    const itemId = await aListWithLanglekker(api);
    await api.patch(`/api/list/items/${itemId}`, { fallbackListingId: await pickFromSearch(api, 'langlekker halfvolle') });

    const res = await api.patch(`/api/list/items/${itemId}`, { fallbackListingId: null });
    expect(res.status).toBe(200);

    expect((await api.get('/api/list')).body.items).toEqual([expect.objectContaining({ id: itemId, fallback: null })]);
  });

  it('keeps the fallback Product when the quantity changes', async () => {
    const api = await aShopper();
    const itemId = await aListWithLanglekker(api);
    const fallbackId = await pickFromSearch(api, 'langlekker halfvolle');
    await api.patch(`/api/list/items/${itemId}`, { fallbackListingId: fallbackId });

    await api.patch(`/api/list/items/${itemId}`, { quantity: 3 });

    expect((await api.get('/api/list')).body.items).toEqual([
      expect.objectContaining({ quantity: 3, fallback: expect.objectContaining({ listingId: fallbackId }) }),
    ]);
  });

  it('keeps the fallback Product when the Item is swapped to another variant', async () => {
    const api = await aShopper();
    const itemId = await aListWithLanglekker(api);
    const fallbackId = await pickFromSearch(api, 'langlekker halfvolle');
    await api.patch(`/api/list/items/${itemId}`, { fallbackListingId: fallbackId });

    await api.put(`/api/list/items/${itemId}/product`, { listingId: await pickFromSearch(api, 'campina halfvolle melk') });

    expect((await api.get('/api/list')).body.items).toEqual([
      expect.objectContaining({ kind: 'product', fallback: expect.objectContaining({ listingId: fallbackId }) }),
    ]);
  });

  it('drops the fallback Product when the Item is swapped to it', async () => {
    const api = await aShopper();
    const itemId = await aListWithLanglekker(api);
    const fallbackId = await pickFromSearch(api, 'langlekker halfvolle');
    await api.patch(`/api/list/items/${itemId}`, { fallbackListingId: fallbackId });

    await api.put(`/api/list/items/${itemId}/product`, { listingId: fallbackId });

    expect((await api.get('/api/list')).body.items).toEqual([
      expect.objectContaining({ product: expect.objectContaining({ listingId: fallbackId }), fallback: null }),
    ]);
  });

  describe('refuses', () => {
    it('a fallback Product that is not in the catalogue', async () => {
      const api = await aShopper();
      const itemId = await aListWithLanglekker(api);
      expect((await api.patch(`/api/list/items/${itemId}`, { fallbackListingId: 999999 })).status).toBe(400);
      expect((await api.get('/api/list')).body.items).toEqual([expect.objectContaining({ fallback: null })]);
    });

    it('the chosen Product as its own fallback', async () => {
      const api = await aShopper();
      const itemId = await aListWithLanglekker(api);
      const chosen = await pickFromSearch(api, 'langlekker volle');
      expect((await api.patch(`/api/list/items/${itemId}`, { fallbackListingId: chosen })).status).toBe(400);
    });

    it('a fallback Product on a Store brand item', async () => {
      const api = await aShopper();
      const storeBrand = await api.post('/api/list/items', { listingId: await pickFromSearch(api, 'ah biologisch') });
      const fallbackId = await pickFromSearch(api, 'campina halfvolle melk');
      expect((await api.patch(`/api/list/items/${storeBrand.body.id}`, { fallbackListingId: fallbackId })).status).toBe(400);
    });

    it('a Store brand Listing as a fallback Product', async () => {
      const api = await aShopper();
      const itemId = await aListWithLanglekker(api);
      const storeBrand = await pickFromSearch(api, 'ah biologisch');
      expect((await api.patch(`/api/list/items/${itemId}`, { fallbackListingId: storeBrand })).status).toBe(400);
    });

    it('the whole change when the fallback is invalid, even with a valid quantity', async () => {
      const api = await aShopper();
      const itemId = await aListWithLanglekker(api);
      expect((await api.patch(`/api/list/items/${itemId}`, { quantity: 4, fallbackListingId: 999999 })).status).toBe(400);
      expect((await api.get('/api/list')).body.items).toEqual([expect.objectContaining({ quantity: 1, fallback: null })]);
    });

    it.each([['nope'], [1.5], [{}]])('a fallbackListingId of %j', async (fallbackListingId) => {
      const api = await aShopper();
      const itemId = await aListWithLanglekker(api);
      expect((await api.patch(`/api/list/items/${itemId}`, { fallbackListingId })).status).toBe(400);
    });

    it('a change with neither quantity nor fallback', async () => {
      const api = await aShopper();
      const itemId = await aListWithLanglekker(api);
      expect((await api.patch(`/api/list/items/${itemId}`, {})).status).toBe(400);
    });

    it('a fallback Product for an Item that is not on the List', async () => {
      const api = await aShopper();
      const itemId = await aListWithLanglekker(api);
      await api.delete(`/api/list/items/${itemId}`);
      const fallbackId = await pickFromSearch(api, 'langlekker halfvolle');
      expect((await api.patch(`/api/list/items/${itemId}`, { fallbackListingId: fallbackId })).status).toBe(404);
    });
  });
});
