import { describe, expect, it } from 'vitest';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// Validation always adds the Picked Items to the open Trip (draft or confirmed), starts a draft
// when none is open, and unpicks what it adds. An Item on the open Trip cannot be Picked.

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

async function addToList(api: Api, query: string, quantity = 1): Promise<number> {
  const res = await api.get(`/api/search?q=${encodeURIComponent(query)}`);
  const [first] = res.body.results as Array<{ id: number }>;
  return (await api.post('/api/list/items', { listingId: first?.id, quantity })).body.id;
}

async function listItem(api: Api, id: number): Promise<{ picked: boolean; onTrip: boolean; quantity: number }> {
  const items = (await api.get('/api/list')).body.items as Array<{ id: number; picked: boolean; onTrip: boolean; quantity: number }>;
  const found = items.find((item) => item.id === id);
  if (!found) throw new Error(`Item ${id} is not on the List`);
  return found;
}

const tripItemIds = (trip: { items: Array<{ itemId: number }> }) => trip.items.map((i) => i.itemId).sort();

interface Listed {
  itemId: number;
  quantity: number;
  ticked: boolean;
  tickedAt: string | null;
  option: { store: { code: string }; effectivePriceCents: number };
}
const listed = (trip: { storeLists: Array<{ items: Listed[] }> }): Listed[] => trip.storeLists.flatMap((l) => l.items);

/** Picks 3 Items and validates: the open draft Trip. */
async function threeOnADraft(api: Api) {
  const ids = [await addToList(api, 'botergoud'), await addToList(api, 'halfvolle'), await addToList(api, 'hagelslag')];
  const draft = await api.post('/api/trips');
  return { ids, tripId: draft.body.id as number };
}

describe('Validation with no open Trip', () => {
  it('starts a draft with the Picked Items, and unpicks them on the List', async () => {
    const api = await aShopper();
    const { ids, tripId } = await threeOnADraft(api);

    const trip = (await api.get(`/api/trips/${tripId}`)).body;
    expect(trip.status).toBe('draft');
    expect(tripItemIds(trip)).toEqual([...ids].sort());
    expect(await listItem(api, ids[0]!)).toMatchObject({ picked: false, onTrip: true });
  });

  it('only takes the Picked Items', async () => {
    const api = await aShopper();
    const boter = await addToList(api, 'botergoud');
    const melk = await addToList(api, 'halfvolle');
    await api.patch(`/api/list/items/${melk}`, { picked: false });

    const res = await api.post('/api/trips');

    expect(res.status).toBe(201);
    expect(tripItemIds(res.body)).toEqual([boter]);
    expect(await listItem(api, melk)).toMatchObject({ picked: false, onTrip: false });
  });
});

describe('Validation with an open draft', () => {
  it('adds the Picked Items to it without asking: 3 then 1 makes 4', async () => {
    const api = await aShopper();
    const { ids, tripId } = await threeOnADraft(api);
    const sugar = await addToList(api, 'suiker');

    const res = await api.post('/api/trips');

    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty('choice');
    expect(res.body).toMatchObject({ id: tripId, status: 'draft' });
    expect(tripItemIds(res.body)).toEqual([...ids, sugar].sort());
    expect(await listItem(api, sugar)).toMatchObject({ picked: false, onTrip: true });
  });

  it('says so when nothing is Picked', async () => {
    const api = await aShopper();
    await threeOnADraft(api);
    expect((await api.post('/api/trips')).status).toBe(409);
  });

  it('ignores a leftover open choice in the request', async () => {
    const api = await aShopper();
    await threeOnADraft(api);
    await addToList(api, 'suiker');
    const res = await api.post('/api/trips', { open: 'replace' });
    expect(res.body.items).toHaveLength(4);
  });
});

describe('Validation with an open confirmed Trip', () => {
  it('adds the Picked Items to it, priced and assigned, leaving ticks and assignments alone', async () => {
    const api = await aShopper();
    const { ids, tripId } = await threeOnADraft(api);
    await api.post(`/api/trips/${tripId}/confirm`);
    api.clock.set('2026-12-08T10:15:00Z');
    await api.patch(`/api/trips/${tripId}/items/${ids[0]}`, { ticked: true });
    const before = (await api.get(`/api/trips/${tripId}`)).body;
    const sugar = await addToList(api, 'suiker');

    api.clock.set('2026-12-08T10:30:00Z');
    const res = await api.post('/api/trips');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: tripId, status: 'confirmed' });
    expect(tripItemIds(res.body)).toEqual([...ids, sugar].sort());
    expect(listed(res.body).find((i) => i.itemId === sugar)).toMatchObject({
      ticked: false,
      option: { store: { code: 'ah' }, effectivePriceCents: 129 },
    });
    for (const old of listed(before)) {
      expect(listed(res.body).find((i) => i.itemId === old.itemId)).toEqual(old);
    }
    expect(listed(res.body).find((i) => i.itemId === ids[0])).toMatchObject({
      ticked: true,
      tickedAt: '2026-12-08T10:15:00.000Z',
    });
    expect(await listItem(api, sugar)).toMatchObject({ picked: false, onTrip: true });
  });
});

describe('An Item on the open Trip', () => {
  it('cannot be Picked', async () => {
    const api = await aShopper();
    const { ids } = await threeOnADraft(api);

    const res = await api.patch(`/api/list/items/${ids[0]}`, { picked: true });

    expect(res.status).toBe(409);
    expect(await listItem(api, ids[0]!)).toMatchObject({ picked: false, onTrip: true });
  });

  it('is left alone by check all', async () => {
    const api = await aShopper();
    const { ids } = await threeOnADraft(api);
    const sugar = await addToList(api, 'suiker');
    await api.patch(`/api/list/items/${sugar}`, { picked: false });

    await api.post('/api/list/picked', { picked: true });

    expect(await listItem(api, ids[0]!)).toMatchObject({ picked: false, onTrip: true });
    expect(await listItem(api, sugar)).toMatchObject({ picked: true, onTrip: false });
  });

  it('can be Picked again once the Trip is closed', async () => {
    const api = await aShopper();
    const { ids, tripId } = await threeOnADraft(api);
    await api.post(`/api/trips/${tripId}/confirm`);
    await api.patch(`/api/trips/${tripId}/items/${ids[0]}`, { ticked: true });
    await api.post(`/api/trips/${tripId}/close`);

    // The ticked Item was bought and left the List; an Item added now is on no Trip.
    const sugar = await addToList(api, 'suiker');
    expect((await api.patch(`/api/list/items/${sugar}`, { picked: true })).status).toBe(200);
    expect(await listItem(api, sugar)).toMatchObject({ onTrip: false });
  });
});

describe('A quantity changed on the List', () => {
  it('is the quantity on a draft Trip', async () => {
    const api = await aShopper();
    const { ids, tripId } = await threeOnADraft(api);

    await api.patch(`/api/list/items/${ids[0]}`, { quantity: 3 });

    const item = (await api.get(`/api/trips/${tripId}`)).body.items.find((i: { itemId: number }) => i.itemId === ids[0]);
    expect(item).toMatchObject({ quantity: 3 });
  });

  it('is the quantity on a confirmed Trip, priced again; a ticked Item keeps its quantity', async () => {
    const api = await aShopper();
    const { ids, tripId } = await threeOnADraft(api);
    await api.post(`/api/trips/${tripId}/confirm`);
    await api.patch(`/api/trips/${tripId}/items/${ids[1]}`, { ticked: true });

    await api.patch(`/api/list/items/${ids[0]}`, { quantity: 3 });
    await api.patch(`/api/list/items/${ids[1]}`, { quantity: 4 });

    const trip = (await api.get(`/api/trips/${tripId}`)).body;
    expect(listed(trip).find((i) => i.itemId === ids[0])).toMatchObject({ quantity: 3, option: { effectivePriceCents: 1065 } });
    expect(listed(trip).find((i) => i.itemId === ids[1])).toMatchObject({ quantity: 1 });
  });
});

describe('An Item removed from the List', () => {
  it('leaves the open draft and the open confirmed Trip', async () => {
    const api = await aShopper();
    const { ids, tripId } = await threeOnADraft(api);

    await api.delete(`/api/list/items/${ids[0]}`);
    expect(tripItemIds((await api.get(`/api/trips/${tripId}`)).body)).toEqual([ids[1], ids[2]].sort());

    await api.post(`/api/trips/${tripId}/confirm`);
    await api.delete(`/api/list/items/${ids[1]}`);
    expect(tripItemIds((await api.get(`/api/trips/${tripId}`)).body)).toEqual([ids[2]]);
  });
});
