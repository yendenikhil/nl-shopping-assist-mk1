import { describe, expect, it } from 'vitest';
import type { OfferMechanism, SourceListing, SourceOffer } from '../../../src/price-sources/price-source.ts';
import { aListing, anOffer, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// Taking a Suggestion from the List (#66) validates that one Item: it goes onto the open Trip (a new
// draft when none is open) with the Suggestion accepted. "No thanks" is the Trip's lasting rejection.

const botergoud = (store: SourceListing['store'], priceCents: number) =>
  aListing({ store, storeListingId: `${store}-boter`, name: 'Campina Botergoud gezouten', priceCents, sizeText: '250 g' });
const boterDirk = botergoud('dirk', 300);
const boterAh = botergoud('ah', 350);
const hagelDirk = aListing({ store: 'dirk', storeListingId: 'dirk-hagel', name: 'De Ruijter Hagelslag puur', priceCents: 389, sizeText: '390 g' });
const melkDirk = aListing({ store: 'dirk', storeListingId: 'dirk-melk', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' });

const onePlusOne: OfferMechanism = { kind: 'n_plus_m_free', buy: 1, free: 1 };
const boterOffer = anOffer(boterAh, { mechanism: onePlusOne, description: '1+1 gratis' });
const catalogue = [boterDirk, boterAh, hagelDirk, melkDirk];

type Api = ReturnType<typeof createTestApp>;

/** Wednesday of the Bonus week 2026-12-07..13. */
async function aShopper(listings: SourceListing[] = catalogue, offers: SourceOffer[] = [boterOffer]) {
  const ah = new FakeConnector('ah', listings.filter((l) => l.store === 'ah'), offers);
  const api = createTestApp({ now: '2026-12-09T09:00:00Z', listings, connectors: [ah] });
  await api.refreshCatalogue();
  return { api, ah };
}

async function add(api: Api, listing: SourceListing, quantity = 1): Promise<number> {
  const found = (await api.get(`/api/search?q=${encodeURIComponent(listing.name)}`)).body.results as Array<{
    id: number;
    store: { code: string };
  }>;
  const { id } = found.find((r) => r.store.code === listing.store)!;
  const itemId = (await api.post('/api/list/items', { listingId: id, quantity })).body.id as number;
  await api.fetchOffers();
  return itemId;
}

async function listItem(api: Api, itemId: number) {
  const items = (await api.get('/api/list')).body.items as Array<{ id: number } & Record<string, any>>;
  return items.find((item) => item.id === itemId)!;
}

const take = (api: Api, itemId: number, suggestionId: string) =>
  api.post(`/api/list/items/${itemId}/suggestions/${suggestionId}/take`);

const storeItems = (trip: any) => trip.storeLists.flatMap((list: any) => list.items) as any[];

describe('Take it', () => {
  it('with no Trip open, starts a draft with that one Item and the Suggestion accepted', async () => {
    const { api } = await aShopper();
    const boterId = await add(api, boterDirk);
    const hagelId = await add(api, hagelDirk);

    const res = await take(api, boterId, 'multibuy-2');

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ store: { code: 'ah', name: 'AH' }, newStoreList: false });
    expect(res.body.trip).toMatchObject({ status: 'draft', items: [{ itemId: boterId, quantity: 2, acceptedSuggestions: ['multibuy-2'] }] });
    expect(res.body.trip.items[0].best).toMatchObject({ store: { code: 'ah' }, effectivePriceCents: 350, offer: { description: '1+1 gratis' } });
    // The other Picked Item waits for Validation.
    expect(await listItem(api, hagelId)).toMatchObject({ picked: true, onTrip: false });
    expect(await listItem(api, boterId)).toMatchObject({ picked: false, onTrip: true, comparison: null });
  });

  it('with a draft Trip open, adds the Item to it', async () => {
    const { api } = await aShopper();
    await add(api, hagelDirk);
    const draft = (await api.post('/api/trips')).body;
    const boterId = await add(api, boterDirk);

    const res = await take(api, boterId, 'multibuy-2');

    expect(res.status).toBe(200);
    expect(res.body.trip.id).toBe(draft.id);
    expect(res.body.trip.items.map((i: any) => i.itemId)).toEqual([draft.items[0].itemId, boterId]);
    expect(res.body.trip.items[1]).toMatchObject({ quantity: 2, acceptedSuggestions: ['multibuy-2'] });
  });

  it('with a confirmed Trip open, adds the Item at the Suggestion\'s Store as a new Store list, and says so', async () => {
    const { api } = await aShopper();
    const melkId = await add(api, melkDirk);
    const draft = (await api.post('/api/trips')).body;
    await api.post(`/api/trips/${draft.id}/confirm`);
    const boterId = await add(api, boterDirk);
    expect((await listItem(api, boterId)).comparison.best.store.code).toBe('dirk');

    const res = await take(api, boterId, 'multibuy-2');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ store: { code: 'ah' }, newStoreList: true });
    expect(res.body.trip.storeLists.map((l: any) => l.store.code)).toEqual(['ah', 'dirk']);
    expect(storeItems(res.body.trip).find((i) => i.itemId === boterId)).toMatchObject({
      quantity: 2,
      ticked: false,
      option: { store: { code: 'ah' }, effectivePriceCents: 350, offer: { description: '1+1 gratis' } },
    });
    expect(storeItems(res.body.trip).find((i) => i.itemId === melkId)).toMatchObject({ option: { store: { code: 'dirk' } } });
  });

  it('with a confirmed Trip open at the Suggestion\'s Store, adds it to that Store list', async () => {
    const hagelAh = aListing({ store: 'ah', storeListingId: 'ah-hagel', name: 'De Ruijter Hagelslag puur', priceCents: 289, sizeText: '390 g' });
    const { api } = await aShopper([...catalogue, hagelAh]);
    await add(api, hagelAh);
    const draft = (await api.post('/api/trips')).body;
    await api.post(`/api/trips/${draft.id}/confirm`);
    const boterId = await add(api, boterDirk);

    const res = await take(api, boterId, 'multibuy-2');

    expect(res.body).toMatchObject({ store: { code: 'ah' }, newStoreList: false });
    expect(res.body.trip.storeLists.map((l: any) => l.store.code)).toEqual(['ah']);
  });

  it('is refused when the Suggestion no longer holds, and nothing is added', async () => {
    const { api } = await aShopper();
    const boterId = await add(api, boterDirk);
    api.clock.set('2026-12-14T09:00:00Z'); // the Bonus week is over

    const res = await take(api, boterId, 'multibuy-2');

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/no longer/);
    expect(await listItem(api, boterId)).toMatchObject({ picked: true, onTrip: false });
    expect((await api.get('/api/trips/latest')).status).toBe(404);
  });

  it('is refused for an Item already on the Trip', async () => {
    const { api } = await aShopper();
    const boterId = await add(api, boterDirk);
    await api.post('/api/trips');

    expect((await take(api, boterId, 'multibuy-2')).status).toBe(409);
  });

  it('is refused for an unknown Item', async () => {
    const { api } = await aShopper();

    expect((await take(api, 999, 'multibuy-2')).status).toBe(404);
  });
});

describe('No thanks', () => {
  it('rejects the Suggestion for good, counted on the Item, and the Trip does not make it either', async () => {
    const { api } = await aShopper();
    const boterId = await add(api, boterDirk);

    const res = await api.post(`/api/list/items/${boterId}/suggestions/multibuy-2/reject`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: boterId, rejectedSuggestions: 1, comparison: { suggestions: [] } });
    const trip = (await api.post('/api/trips')).body;
    expect(trip.items[0].suggestions).toEqual([]);
  });

  it('on the Trip is the same rejection: the List does not make it again', async () => {
    const { api } = await aShopper();
    const boterId = await add(api, boterDirk);
    const trip = (await api.post('/api/trips')).body;
    await api.post(`/api/trips/${trip.id}/items/${boterId}/suggestions/multibuy-2/reject`);

    await api.delete(`/api/trips/${trip.id}/items/${boterId}`); // off the Trip

    expect(await listItem(api, boterId)).toMatchObject({ onTrip: false, rejectedSuggestions: 1, comparison: { suggestions: [] } });
  });

  it('is refused for a Suggestion the List is not making', async () => {
    const { api } = await aShopper();
    const boterId = await add(api, boterDirk);

    expect((await api.post(`/api/list/items/${boterId}/suggestions/upsize-1/reject`)).status).toBe(409);
  });
});

describe('Activity of a Suggestion', () => {
  const activity = async (api: Api) => (await api.get('/api/activity')).body.entries as Array<{ id: number; text: string; canUndo: boolean }>;

  it('records taking it and undoing takes the Item off the Trip again', async () => {
    const { api } = await aShopper();
    const boterId = await add(api, boterDirk);
    await take(api, boterId, 'multibuy-2');
    const [entry] = await activity(api);
    expect(entry!.text).toBe('Member of Household 1 took a suggestion for Campina Botergoud gezouten');

    expect((await api.post(`/api/activity/${entry!.id}/undo`)).status).toBe(200);
    expect(await listItem(api, boterId)).toMatchObject({ picked: true, onTrip: false });

    // The undo is an entry of its own, and undoing it takes the Suggestion again.
    const [undo] = await activity(api);
    expect(undo!.canUndo).toBe(true);
    expect((await api.post(`/api/activity/${undo!.id}/undo`)).status).toBe(200);
    expect(await listItem(api, boterId)).toMatchObject({ picked: false, onTrip: true }); // as it was just after taking it
  });

  it('records rejecting it, and undoing makes the Suggestion again', async () => {
    const { api } = await aShopper();
    const boterId = await add(api, boterDirk);
    await api.post(`/api/list/items/${boterId}/suggestions/multibuy-2/reject`);
    const [entry] = await activity(api);
    expect(entry!.text).toContain('rejected a suggestion for Campina Botergoud gezouten');

    await api.post(`/api/activity/${entry!.id}/undo`);
    expect(await listItem(api, boterId)).toMatchObject({ rejectedSuggestions: 0 });
  });
});
