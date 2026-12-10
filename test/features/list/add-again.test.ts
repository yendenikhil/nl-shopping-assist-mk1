import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// Adding a Product that is already on the List (the owner's rule A, #50): the List keeps every
// Item, so search and "+ add to List" on the Offers tab often find one. Adding it again means
// "one more": it Picks the Item and adds the quantity. An Item already on the open Trip is not
// Picked (it is on the Trip); its quantity goes up there too.

const catalogue = [
  aListing({ store: 'dirk', storeListingId: '1341', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' }),
  aListing({ store: 'ah', storeListingId: 'wi138503', name: 'Campina Botergoud gezouten roomboter', priceCents: 475, sizeText: '250 g' }),
  aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' }),
  aListing({ store: 'ah', name: 'AH Halfvolle melk', priceCents: 109, sizeText: '1 l' }),
];

type Api = ReturnType<typeof createTestApp>;
interface ListItem {
  id: number;
  picked: boolean;
  onTrip: boolean;
  quantity: number;
}

async function aShopper(): Promise<Api> {
  const api = createTestApp({ listings: catalogue });
  await api.post('/api/catalogue/import');
  return api;
}

async function listingId(api: Api, store: string, name: string): Promise<number> {
  const { results } = (await api.get(`/api/search?q=${encodeURIComponent(name)}`)).body as {
    results: Array<{ id: number; name: string; store: { code: string } }>;
  };
  const found = results.find((l) => l.store.code === store && l.name === name);
  if (!found) throw new Error(`No ${store} Listing ${name}`);
  return found.id;
}

async function listItems(api: Api): Promise<ListItem[]> {
  return (await api.get('/api/list')).body.items as ListItem[];
}

async function tripQuantity(api: Api, itemId: number): Promise<number | undefined> {
  const trip = (await api.get('/api/trips/latest')).body as {
    items: Array<{ itemId: number; quantity: number }>;
  };
  return trip.items.find((item) => item.itemId === itemId)?.quantity;
}

describe('Adding a Product already on the List', () => {
  it('Picks an unpicked Item and adds the quantity, without a second Item', async () => {
    const api = await aShopper();
    const melk = await listingId(api, 'ah', 'Campina Halfvolle melk');
    const { id } = (await api.post('/api/list/items', { listingId: melk })).body;
    await api.patch(`/api/list/items/${id}`, { picked: false });

    const again = await api.post('/api/list/items', { listingId: melk });

    expect(again.body).toMatchObject({ id, picked: true, quantity: 2 });
    expect(await listItems(api)).toEqual([expect.objectContaining({ id, picked: true, quantity: 2 })]);
  });

  it('finds the Item through another Store’s Listing of the same Product', async () => {
    const api = await aShopper();
    const dirk = await listingId(api, 'dirk', 'Campina Botergoud gezouten');
    const ah = await listingId(api, 'ah', 'Campina Botergoud gezouten roomboter');
    const link = await api.post('/api/matches/link', { listingId: dirk, otherListingId: ah });
    expect(link.status).toBe(200);
    const { id } = (await api.post('/api/list/items', { listingId: dirk })).body;
    await api.patch(`/api/list/items/${id}`, { picked: false });

    await api.post('/api/list/items', { listingId: ah });

    expect(await listItems(api)).toEqual([expect.objectContaining({ id, picked: true, quantity: 2 })]);
  });

  it('keeps a different Product a new Item', async () => {
    const api = await aShopper();
    await api.post('/api/list/items', { listingId: await listingId(api, 'ah', 'Campina Halfvolle melk') });

    await api.post('/api/list/items', { listingId: await listingId(api, 'ah', 'AH Halfvolle melk') });

    expect(await listItems(api)).toHaveLength(2);
  });

  it('on a draft Trip: the Item stays unpicked and the Trip takes the new quantity', async () => {
    const api = await aShopper();
    const melk = await listingId(api, 'ah', 'Campina Halfvolle melk');
    const { id } = (await api.post('/api/list/items', { listingId: melk })).body;
    await api.post('/api/trips');

    const again = await api.post('/api/list/items', { listingId: melk });

    expect(again.body).toMatchObject({ id, picked: false, onTrip: true, quantity: 2 });
    expect(await tripQuantity(api, id)).toBe(2);
  });

  it('on a confirmed Trip: the Trip takes the new quantity', async () => {
    const api = await aShopper();
    const melk = await listingId(api, 'ah', 'Campina Halfvolle melk');
    const { id } = (await api.post('/api/list/items', { listingId: melk })).body;
    const trip = (await api.post('/api/trips')).body as { id: number };
    expect((await api.post(`/api/trips/${trip.id}/confirm`)).status).toBe(200);

    await api.post('/api/list/items', { listingId: melk, quantity: 2 });

    const confirmed = (await api.get('/api/trips/latest')).body as {
      status: string;
      storeLists: Array<{ items: Array<{ itemId: number; quantity: number }> }>;
    };
    expect(confirmed.status).toBe('confirmed');
    const onStoreList = confirmed.storeLists.flatMap((list) => list.items).find((item) => item.itemId === id);
    expect(onStoreList?.quantity).toBe(3);
    expect((await listItems(api)).find((item) => item.id === id)).toMatchObject({ picked: false, quantity: 3 });
  });

  it('already ticked on the Trip: the one more is Picked for the next Trip when the Trip closes', async () => {
    const api = await aShopper();
    const melk = await listingId(api, 'ah', 'Campina Halfvolle melk');
    const { id } = (await api.post('/api/list/items', { listingId: melk })).body;
    const trip = (await api.post('/api/trips')).body as { id: number };
    await api.post(`/api/trips/${trip.id}/confirm`);
    expect((await api.patch(`/api/trips/${trip.id}/items/${id}`, { ticked: true })).status).toBe(200);

    await api.post('/api/list/items', { listingId: melk });
    expect((await api.post(`/api/trips/${trip.id}/close`)).status).toBe(200);

    expect(await listItems(api)).toEqual([expect.objectContaining({ id, picked: true, quantity: 1 })]);
  });
});
