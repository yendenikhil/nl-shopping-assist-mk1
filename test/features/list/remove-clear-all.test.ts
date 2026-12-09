import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// Remove and Clear all (#54): either takes the Item off the open Trip unless it is ticked.
// Removed Items stay known to autocomplete as "added before".

const catalogue = [
  aListing({ store: 'dirk', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' }),
  aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' }),
  aListing({ store: 'ah', name: 'De Ruijter Hagelslag puur', priceCents: 289, sizeText: '390 g' }),
  aListing({ store: 'ah', name: 'Van Gilse Suiker', priceCents: 129, sizeText: '1 kg' }),
];

type Api = ReturnType<typeof createTestApp>;

async function aShopper(): Promise<Api> {
  const api = createTestApp({ listings: catalogue });
  await api.post('/api/catalogue/import');
  return api;
}

async function addToList(api: Api, query: string): Promise<number> {
  const res = await api.get(`/api/search?q=${encodeURIComponent(query)}`);
  const [first] = res.body.results as Array<{ id: number }>;
  return (await api.post('/api/list/items', { listingId: first?.id, quantity: 1 })).body.id;
}

const tripItemIds = (trip: { items: Array<{ itemId: number }> }) => trip.items.map((i) => i.itemId).sort();
const listIds = async (api: Api) =>
  ((await api.get('/api/list')).body.items as Array<{ id: number }>).map((i) => i.id);

/** Three Items validated onto a confirmed Trip, the first one ticked; then a fourth Item on the List. */
async function aConfirmedTripWithOneTicked(api: Api) {
  const ids = [await addToList(api, 'botergoud'), await addToList(api, 'halfvolle'), await addToList(api, 'hagelslag')];
  const tripId = (await api.post('/api/trips')).body.id as number;
  await api.post(`/api/trips/${tripId}/confirm`);
  await api.patch(`/api/trips/${tripId}/items/${ids[0]}`, { ticked: true });
  const fourth = await addToList(api, 'suiker');
  return { ids, tripId, fourth };
}

describe('Remove', () => {
  it('keeps a ticked Item on the open Trip when it is removed from the List', async () => {
    const api = await aShopper();
    const { ids, tripId } = await aConfirmedTripWithOneTicked(api);

    expect((await api.delete(`/api/list/items/${ids[0]}`)).status).toBe(204);
    expect(await listIds(api)).not.toContain(ids[0]);
    expect(tripItemIds((await api.get(`/api/trips/${tripId}`)).body)).toEqual([...ids].sort());
  });

  it('takes an unticked Item off the open Trip', async () => {
    const api = await aShopper();
    const { ids, tripId } = await aConfirmedTripWithOneTicked(api);

    await api.delete(`/api/list/items/${ids[1]}`);
    expect(tripItemIds((await api.get(`/api/trips/${tripId}`)).body)).toEqual([ids[0], ids[2]].sort());
  });

  it('leaves the removed Item known to autocomplete as added before', async () => {
    const api = await aShopper();
    const id = await addToList(api, 'botergoud');
    await api.delete(`/api/list/items/${id}`);

    const res = await api.get('/api/list/autocomplete?q=botergoud');
    expect(res.body.candidates[0]).toMatchObject({ previouslyAdded: true });
  });
});

describe('Clear all', () => {
  it('says how many Items would leave the open Trip: only the unticked ones', async () => {
    const api = await aShopper();
    await aConfirmedTripWithOneTicked(api);

    const preview = await api.get('/api/list/clear-all');
    expect(preview.body).toEqual({ itemsOnList: 4, itemsLeavingTrip: 2 });
    // Asking changes nothing (cancelling the confirm).
    expect(await listIds(api)).toHaveLength(4);
  });

  it('empties the List, takes the unticked Items off the open Trip and keeps the ticked one', async () => {
    const api = await aShopper();
    const { ids, tripId } = await aConfirmedTripWithOneTicked(api);

    const res = await api.delete('/api/list');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ removed: 4, takenOffTrip: 2 });
    expect(await listIds(api)).toEqual([]);
    expect(tripItemIds((await api.get(`/api/trips/${tripId}`)).body)).toEqual([ids[0]]);
  });

  it('works without an open Trip, and on an empty List', async () => {
    const api = await aShopper();
    await addToList(api, 'suiker');
    expect((await api.get('/api/list/clear-all')).body).toEqual({ itemsOnList: 1, itemsLeavingTrip: 0 });
    expect((await api.delete('/api/list')).body).toEqual({ removed: 1, takenOffTrip: 0 });
    expect((await api.delete('/api/list')).body).toEqual({ removed: 0, takenOffTrip: 0 });
  });

  it('leaves the cleared Items known to autocomplete as added before', async () => {
    const api = await aShopper();
    await addToList(api, 'suiker');
    await api.delete('/api/list');

    const res = await api.get('/api/list/autocomplete?q=suiker');
    expect(res.body.candidates[0]).toMatchObject({ previouslyAdded: true });
  });
});
