import { describe, expect, it } from 'vitest';
import type { SourceListing } from '../../../src/price-sources/price-source.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const boter = aListing({ store: 'dirk', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' });
const melk = aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' });

type Api = ReturnType<typeof createTestApp>;

async function aShopper(listings: SourceListing[] = [boter, melk]): Promise<Api> {
  const api = createTestApp({ listings });
  await api.post('/api/catalogue/import');
  return api;
}

async function addToList(api: Api, query: string, quantity = 1): Promise<number> {
  const res = await api.get(`/api/search?q=${encodeURIComponent(query)}`);
  const [first] = res.body.results as Array<{ id: number }>;
  if (!first) throw new Error(`nothing found for ${query}`);
  const added = await api.post('/api/list/items', { listingId: first.id, quantity });
  return added.body.id;
}

/** Validates and confirms the List: the Trip's Store lists are ready for the shop. */
async function aConfirmedTrip(api: Api): Promise<number> {
  const draft = await api.post('/api/trips');
  await api.post(`/api/trips/${draft.body.id}/confirm`);
  return draft.body.id;
}

interface StoreListItem {
  itemId: number;
  ticked: boolean;
  tickedAt: string | null;
}

function storeListItem(trip: { storeLists: Array<{ items: StoreListItem[] }> }, itemId: number): StoreListItem {
  const found = trip.storeLists.flatMap((list) => list.items).find((item) => item.itemId === itemId);
  if (!found) throw new Error(`Item ${itemId} is on no Store list`);
  return found;
}

function listItemIds(res: { body: { items: Array<{ id: number }> } }): number[] {
  return res.body.items.map((item) => item.id);
}

describe('Ticking off a Store list', () => {
  it('starts with nothing ticked', async () => {
    const api = await aShopper();
    const boterId = await addToList(api, 'botergoud');
    const tripId = await aConfirmedTrip(api);

    const trip = await api.get(`/api/trips/${tripId}`);
    expect(storeListItem(trip.body, boterId)).toMatchObject({ ticked: false, tickedAt: null });
  });

  it('ticks an Item, and the tick is still there when the Trip is shown again', async () => {
    const api = await aShopper();
    const boterId = await addToList(api, 'botergoud');
    const melkId = await addToList(api, 'halfvolle');
    const tripId = await aConfirmedTrip(api);

    api.clock.set('2026-12-08T10:15:00Z');
    const res = await api.patch(`/api/trips/${tripId}/items/${boterId}`, { ticked: true });

    expect(res.status).toBe(200);
    expect(storeListItem(res.body, boterId)).toMatchObject({ ticked: true, tickedAt: '2026-12-08T10:15:00.000Z' });
    const shown = await api.get(`/api/trips/${tripId}`);
    expect(storeListItem(shown.body, boterId)).toMatchObject({ ticked: true, tickedAt: '2026-12-08T10:15:00.000Z' });
    expect(storeListItem(shown.body, melkId)).toMatchObject({ ticked: false });
  });

  it('unticks an Item', async () => {
    const api = await aShopper();
    const boterId = await addToList(api, 'botergoud');
    const tripId = await aConfirmedTrip(api);
    await api.patch(`/api/trips/${tripId}/items/${boterId}`, { ticked: true });

    const res = await api.patch(`/api/trips/${tripId}/items/${boterId}`, { ticked: false });

    expect(res.status).toBe(200);
    expect(storeListItem(res.body, boterId)).toMatchObject({ ticked: false, tickedAt: null });
  });

  it('only ticks Items on a Store list of a confirmed Trip', async () => {
    const api = await aShopper();
    const boterId = await addToList(api, 'botergoud');
    const draft = await api.post('/api/trips');

    expect((await api.patch(`/api/trips/${draft.body.id}/items/${boterId}`, { ticked: true })).status).toBe(409);

    await api.post(`/api/trips/${draft.body.id}/confirm`);
    expect((await api.patch(`/api/trips/${draft.body.id}/items/999`, { ticked: true })).status).toBe(404);
    expect((await api.patch(`/api/trips/999/items/${boterId}`, { ticked: true })).status).toBe(404);
    expect((await api.patch(`/api/trips/${draft.body.id}/items/${boterId}`, { ticked: 'yes' })).status).toBe(400);
  });

  it('cannot tick a not matched Item, which is on no Store list', async () => {
    const api = await aShopper();
    const boterId = await addToList(api, 'botergoud');
    await addToList(api, 'halfvolle');
    api.clock.advanceDays(1);
    api.baseline.listings = [melk];
    await api.post('/api/catalogue/import');
    const tripId = await aConfirmedTrip(api);

    expect((await api.patch(`/api/trips/${tripId}/items/${boterId}`, { ticked: true })).status).toBe(404);
  });
});

describe('Closing a Trip', () => {
  it('takes ticked Items off the List and leaves unticked ones on it', async () => {
    const api = await aShopper();
    const boterId = await addToList(api, 'botergoud');
    const melkId = await addToList(api, 'halfvolle');
    const tripId = await aConfirmedTrip(api);
    await api.patch(`/api/trips/${tripId}/items/${boterId}`, { ticked: true });

    const res = await api.post(`/api/trips/${tripId}/close`);

    expect(res.status).toBe(200);
    expect(listItemIds(await api.get('/api/list'))).toEqual([melkId]);
  });

  it('returns not matched Items to the List', async () => {
    const api = await aShopper();
    const boterId = await addToList(api, 'botergoud');
    const melkId = await addToList(api, 'halfvolle');
    api.clock.advanceDays(1);
    api.baseline.listings = [melk];
    await api.post('/api/catalogue/import');
    const tripId = await aConfirmedTrip(api);
    await api.patch(`/api/trips/${tripId}/items/${melkId}`, { ticked: true });

    await api.post(`/api/trips/${tripId}/close`);

    expect(listItemIds(await api.get('/api/list'))).toEqual([boterId]);
  });

  it('keeps what more was put on the List during the Trip', async () => {
    const api = await aShopper();
    const boterId = await addToList(api, 'botergoud', 2);
    const tripId = await aConfirmedTrip(api);
    await api.patch(`/api/trips/${tripId}/items/${boterId}`, { ticked: true });
    await addToList(api, 'botergoud', 1);

    await api.post(`/api/trips/${tripId}/close`);

    expect((await api.get('/api/list')).body.items).toEqual([expect.objectContaining({ id: boterId, quantity: 1 })]);
  });

  it('keeps the closed Trip and its ticked Items as the purchase record', async () => {
    const api = await aShopper();
    const boterId = await addToList(api, 'botergoud', 2);
    const melkId = await addToList(api, 'halfvolle');
    const tripId = await aConfirmedTrip(api);
    api.clock.set('2026-12-08T10:15:00Z');
    await api.patch(`/api/trips/${tripId}/items/${boterId}`, { ticked: true });

    api.clock.set('2026-12-08T10:40:00Z');
    const res = await api.post(`/api/trips/${tripId}/close`);

    expect(res.body).toMatchObject({ id: tripId, status: 'closed', closedAt: '2026-12-08T10:40:00.000Z' });
    const shown = await api.get(`/api/trips/${tripId}`);
    expect(shown.body).toEqual(res.body);
    expect(storeListItem(shown.body, boterId)).toMatchObject({ ticked: true, tickedAt: '2026-12-08T10:15:00.000Z' });
    expect(storeListItem(shown.body, melkId)).toMatchObject({ ticked: false });
  });

  it('can only close a confirmed Trip, once', async () => {
    const api = await aShopper();
    const boterId = await addToList(api, 'botergoud');
    const draft = await api.post('/api/trips');
    expect((await api.post(`/api/trips/${draft.body.id}/close`)).status).toBe(409);

    await api.post(`/api/trips/${draft.body.id}/confirm`);
    await api.post(`/api/trips/${draft.body.id}/close`);
    expect((await api.post(`/api/trips/${draft.body.id}/close`)).status).toBe(409);
    expect((await api.patch(`/api/trips/${draft.body.id}/items/${boterId}`, { ticked: true })).status).toBe(409);
    expect((await api.post('/api/trips/999/close')).status).toBe(404);
  });

  it('is kept when the List is validated again', async () => {
    const api = await aShopper();
    await addToList(api, 'botergoud');
    const tripId = await aConfirmedTrip(api);
    await api.post(`/api/trips/${tripId}/close`);

    await api.post('/api/trips');

    expect((await api.get(`/api/trips/${tripId}`)).body.status).toBe('closed');
  });
});
