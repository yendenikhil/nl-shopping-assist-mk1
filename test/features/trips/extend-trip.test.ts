import { describe, expect, it } from 'vitest';
import type { SourceListing } from '../../../src/price-sources/price-source.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// One live Trip (#34, #52): Validation adds the Picked Items to the open confirmed Trip, with no
// question. What the List changes meanwhile (quantity, removal) reaches the Trip as it happens.

const boter = aListing({ store: 'dirk', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' });
const hagelDirk = aListing({ store: 'dirk', name: 'De Ruijter Hagelslag puur', priceCents: 389, sizeText: '390 g' });
const hagelAh = aListing({ store: 'ah', name: 'De Ruijter Hagelslag puur', priceCents: 289, sizeText: '390 g' });
const pindaDirk = aListing({ store: 'dirk', name: 'Calvé Pindakaas', priceCents: 339, sizeText: '350 g' });
const pindaAh = aListing({ store: 'ah', name: 'Calvé Pindakaas', priceCents: 319, sizeText: '350 g' });
const melkAh = aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' });
const catalogue: SourceListing[] = [boter, hagelDirk, hagelAh, pindaDirk, pindaAh, melkAh];

type Api = ReturnType<typeof createTestApp>;

async function aShopper(settings: Record<string, number> = { storeCap: 2, moveThresholdCents: 50 }): Promise<Api> {
  const api = createTestApp({ listings: catalogue });
  await api.post('/api/catalogue/import');
  await api.patch('/api/settings', settings);
  return api;
}

async function addToList(api: Api, query: string, quantity = 1): Promise<number> {
  const res = await api.get(`/api/search?q=${encodeURIComponent(query)}`);
  const [first] = res.body.results as Array<{ id: number }>;
  if (!first) throw new Error(`nothing found for ${query}`);
  return (await api.post('/api/list/items', { listingId: first.id, quantity })).body.id;
}

/** Puts the boter on the List and validates and confirms it: the open Trip. */
async function anOpenTrip(api: Api): Promise<{ tripId: number; boterId: number }> {
  const boterId = await addToList(api, 'botergoud');
  const draft = await api.post('/api/trips');
  await api.post(`/api/trips/${draft.body.id}/confirm`);
  return { tripId: draft.body.id, boterId };
}

interface StoreListItem {
  itemId: number;
  quantity: number;
  ticked: boolean;
  tickedAt: string | null;
  option: { store: { code: string }; effectivePriceCents: number };
}

interface TripItem {
  itemId: number;
  reason: string;
  best: { store: { code: string } };
}

type StoreLists = { storeLists: Array<{ store: { code: string }; items: StoreListItem[] }> };

function storeItems(trip: StoreLists): StoreListItem[] {
  return trip.storeLists.flatMap((list) => list.items);
}

function storeItem(trip: StoreLists, itemId: number): StoreListItem {
  const found = storeItems(trip).find((item) => item.itemId === itemId);
  if (!found) throw new Error(`Item ${itemId} is on no Store list`);
  return found;
}

const tripItem = (trip: { items: TripItem[] }, itemId: number) => trip.items.find((i) => i.itemId === itemId);

const listItemIds = async (api: Api) =>
  ((await api.get('/api/list')).body.items as Array<{ id: number }>).map((item) => item.id);

describe('Validating while a Trip is open adds to it', () => {
  it('keeps existing assignments and ticks, and shows the new Items tickable', async () => {
    const api = await aShopper();
    const { tripId, boterId } = await anOpenTrip(api);
    api.clock.set('2026-12-08T10:15:00Z');
    await api.patch(`/api/trips/${tripId}/items/${boterId}`, { ticked: true });
    const melkId = await addToList(api, 'halfvolle');

    api.clock.set('2026-12-08T10:30:00Z');
    const res = await api.post('/api/trips');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: tripId, status: 'confirmed' });
    expect(storeItem(res.body, boterId)).toMatchObject({
      ticked: true,
      tickedAt: '2026-12-08T10:15:00.000Z',
      option: { store: { code: 'dirk' }, effectivePriceCents: 355 },
    });
    expect(storeItem(res.body, melkId)).toMatchObject({ ticked: false, option: { store: { code: 'ah' } } });

    const ticked = await api.patch(`/api/trips/${tripId}/items/${melkId}`, { ticked: true });
    expect(storeItem(ticked.body, melkId).ticked).toBe(true);
  });

  it('does not move existing Items when prices change', async () => {
    const api = await aShopper();
    const { boterId } = await anOpenTrip(api);
    api.clock.advanceDays(1);
    api.baseline.listings = catalogue.map((l) => (l === boter ? { ...l, priceCents: 999 } : l));
    await api.post('/api/catalogue/import');
    await addToList(api, 'halfvolle');

    const res = await api.post('/api/trips');

    expect(storeItem(res.body, boterId).option).toMatchObject({ store: { code: 'dirk' }, effectivePriceCents: 355 });
  });

  it("assigns new Items under the Trip's Stores: a Store joins only for a saving over the threshold", async () => {
    const api = await aShopper();
    const { tripId } = await anOpenTrip(api);
    const hagelId = await addToList(api, 'hagelslag'); // 100 cheaper at AH: over the threshold
    const pindaId = await addToList(api, 'pindakaas'); // 20 cheaper at AH: under it

    const res = await api.post('/api/trips');

    expect(res.body.id).toBe(tripId);
    expect(tripItem(res.body, hagelId)).toMatchObject({ best: { store: { code: 'ah' } }, reason: 'cheaper_elsewhere' });
    expect(tripItem(res.body, pindaId)).toMatchObject({ best: { store: { code: 'dirk' } }, reason: 'move_threshold' });
  });

  it('never exceeds the Store cap: new Items stay in the Trip Stores, or are not matched', async () => {
    const api = await aShopper({ storeCap: 1, moveThresholdCents: 50 });
    await anOpenTrip(api);
    const hagelId = await addToList(api, 'hagelslag');
    const melkId = await addToList(api, 'halfvolle');

    const res = await api.post('/api/trips');

    expect(storeItem(res.body, hagelId)).toMatchObject({ option: { store: { code: 'dirk' } } });
    expect(tripItem(res.body, hagelId)?.reason).toBe('store_cap');
    // A confirmed Trip shows its not matched Items without the cap reason (README: Confirmed).
    expect(res.body.notMatched.map((n: { itemId: number }) => n.itemId)).toEqual([melkId]);
    expect(res.body.storeLists.map((l: { store: { code: string } }) => l.store.code)).toEqual(['dirk']);
  });

  it('with nothing Picked, says so and leaves the open Trip unchanged', async () => {
    const api = await aShopper();
    const { tripId } = await anOpenTrip(api);
    const before = (await api.get(`/api/trips/${tripId}`)).body;

    const res = await api.post('/api/trips');

    expect(res.status).toBe(409);
    expect((await api.get(`/api/trips/${tripId}`)).body).toEqual(before);
  });
});

describe('Changes on the List during a Trip', () => {
  it('updates the quantity of an unticked Item at once, and plans it again', async () => {
    const api = await aShopper();
    const { tripId, boterId } = await anOpenTrip(api);

    await api.patch(`/api/list/items/${boterId}`, { quantity: 3 });

    const res = await api.get(`/api/trips/${tripId}`);
    expect(res.body.id).toBe(tripId);
    expect(storeItem(res.body, boterId)).toMatchObject({ quantity: 3, option: { effectivePriceCents: 1065 } });
  });

  it('never changes a ticked Item: a raised quantity leaves only the extra on the List at close', async () => {
    const api = await aShopper();
    const { tripId, boterId } = await anOpenTrip(api);
    await api.patch(`/api/trips/${tripId}/items/${boterId}`, { ticked: true });
    await api.patch(`/api/list/items/${boterId}`, { quantity: 3 });

    const res = await api.get(`/api/trips/${tripId}`);
    expect(storeItem(res.body, boterId)).toMatchObject({ quantity: 1, ticked: true });

    await api.post(`/api/trips/${tripId}/close`);
    expect((await api.get('/api/list')).body.items).toEqual([expect.objectContaining({ id: boterId, quantity: 2 })]);
  });

  it('drops an unticked Item that was removed from the List out of the Trip', async () => {
    const api = await aShopper();
    const { tripId, boterId } = await anOpenTrip(api);
    const hagelId = await addToList(api, 'hagelslag');
    await api.post('/api/trips');
    await api.delete(`/api/list/items/${hagelId}`);

    const res = await api.get(`/api/trips/${tripId}`);

    expect(res.body.id).toBe(tripId);
    expect(storeItems(res.body).map((i) => i.itemId)).toEqual([boterId]);
  });

  it('keeps a ticked Item that was removed from the List: it is still a purchase', async () => {
    const api = await aShopper();
    const { tripId, boterId } = await anOpenTrip(api);
    await api.patch(`/api/trips/${tripId}/items/${boterId}`, { ticked: true });
    await api.delete(`/api/list/items/${boterId}`);

    const res = await api.get(`/api/trips/${tripId}`);
    expect(storeItem(res.body, boterId).ticked).toBe(true);

    await api.post(`/api/trips/${tripId}/close`);
    expect((await api.get('/api/purchases')).body.purchases).toEqual([expect.objectContaining({ itemId: boterId })]);
  });
});

describe('Closing keeps unticked Items', () => {
  it('does not count them as purchases, and Picks them again', async () => {
    const api = await aShopper();
    const { tripId, boterId } = await anOpenTrip(api);
    await addToList(api, 'hagelslag');
    await api.post('/api/trips');
    await api.patch(`/api/trips/${tripId}/items/${boterId}`, { ticked: true });

    await api.post(`/api/trips/${tripId}/close`);

    const list = (await api.get('/api/list')).body.items as Array<{ id: number; picked: boolean }>;
    expect(list.map((i) => [i.id === boterId, i.picked])).toEqual([[true, false], [false, true]]);
    expect((await api.get('/api/purchases')).body.purchases).toHaveLength(1);
  });
});
