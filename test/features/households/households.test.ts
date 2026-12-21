import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../../src/db/database.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// ADR-0011: a Household's List, rejected suggestions, Trips and purchases are its own. Two
// Households share one Installation (one database, one Catalogue) and see nothing of each other's.

const boter = aListing({ store: 'dirk', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' });
const melk = aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' });

async function twoHouseholds() {
  const db = openDatabase(':memory:');
  db.exec("INSERT INTO households (id, name) VALUES (2, 'The neighbours')");
  const first = createTestApp({ db, listings: [boter, melk] });
  await first.refreshCatalogue();
  const second = createTestApp({ db, householdId: 2 });
  return { first, second };
}

type Api = ReturnType<typeof createTestApp>;

async function addToList(api: Api, query: string): Promise<number> {
  const res = await api.get(`/api/search?q=${encodeURIComponent(query)}`);
  const [found] = res.body.results as Array<{ id: number }>;
  return (await api.post('/api/list/items', { listingId: found!.id })).body.id;
}

async function shopped(api: Api, query: string): Promise<{ tripId: number; itemId: number }> {
  const itemId = await addToList(api, query);
  const trip = await api.post('/api/trips');
  await api.post(`/api/trips/${trip.body.id}/confirm`);
  await api.patch(`/api/trips/${trip.body.id}/items/${itemId}`, { ticked: true });
  await api.post(`/api/trips/${trip.body.id}/close`);
  return { tripId: trip.body.id, itemId };
}

describe('Households', () => {
  it('start with an empty List each, whatever the other adds', async () => {
    const { first, second } = await twoHouseholds();
    await addToList(first, 'botergoud');

    expect((await first.get('/api/list')).body.items).toHaveLength(1);
    expect((await second.get('/api/list')).body.items).toEqual([]);
  });

  it('cannot read or change each other\'s Items', async () => {
    const { first, second } = await twoHouseholds();
    const itemId = await addToList(first, 'botergoud');

    expect((await second.patch(`/api/list/items/${itemId}`, { quantity: 5 })).status).toBe(404);
    expect((await second.delete(`/api/list/items/${itemId}`)).status).toBe(404);
    expect((await second.put(`/api/list/items/${itemId}/product`, { listingId: 1 })).status).toBe(404);
    expect((await second.get(`/api/list/items/${itemId}/same-item-candidates?q=boter`)).status).toBe(404);
    expect((await first.get('/api/list')).body.items[0]).toMatchObject({ id: itemId, quantity: 1 });
  });

  it('keep their own Trips: nothing to see of the other\'s, and each has its own open Trip', async () => {
    const { first, second } = await twoHouseholds();
    await addToList(first, 'botergoud');
    const trip = await first.post('/api/trips');
    expect(trip.status).toBe(201);

    expect((await second.get(`/api/trips/${trip.body.id}`)).status).toBe(404);
    expect((await second.get('/api/trips/latest')).status).toBe(404);
    expect((await second.post(`/api/trips/${trip.body.id}/confirm`)).status).toBe(404);
    expect((await second.post(`/api/trips/${trip.body.id}/close`)).status).toBe(404);
    expect((await second.delete(`/api/trips/${trip.body.id}/items/1`)).status).toBe(404);

    await addToList(second, 'halfvolle');
    const own = await second.post('/api/trips');
    expect(own.status).toBe(201);
    expect(own.body.id).not.toBe(trip.body.id);
    expect(own.body.items).toHaveLength(1);
    expect((await first.get('/api/trips/latest')).body.id).toBe(trip.body.id);
  });

  it('keep their own purchases', async () => {
    const { first, second } = await twoHouseholds();
    await shopped(first, 'botergoud');

    expect((await first.get('/api/purchases')).body.purchases).toHaveLength(1);
    expect((await second.get('/api/purchases')).body.purchases).toEqual([]);
  });

  it('keep their own rejected suggestions, even for the same Listing', async () => {
    const { first, second } = await twoHouseholds();
    const a = await addToList(first, 'botergoud');
    const b = await addToList(second, 'botergoud');
    const db = first.deps.db;
    db.prepare("INSERT INTO item_rejected_suggestions (item_id, suggestion_id, rejected_at, household_id) VALUES (?, 'upsize-1', 'x', 1)").run(a);

    expect((await first.get('/api/list')).body.items[0].rejectedSuggestions).toBe(1);
    expect((await second.get('/api/list')).body.items[0]).toMatchObject({ id: b, rejectedSuggestions: 0 });
    expect((await second.delete(`/api/list/items/${a}/rejected-suggestions`)).status).toBe(404);
  });

  it('see "previously added" only for what they added themselves', async () => {
    const { first, second } = await twoHouseholds();
    await addToList(first, 'botergoud');

    const seen = async (api: Api) =>
      ((await api.get('/api/list/autocomplete?q=botergoud')).body.candidates as Array<{ previouslyAdded: boolean }>)[0]!.previouslyAdded;
    expect(await seen(first)).toBe(true);
    expect(await seen(second)).toBe(false);
  });
});
