import { describe, expect, it } from 'vitest';
import type { SourceListing } from '../../../src/price-sources/price-source.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// Same name and Pack size at several Stores: the import's Matching links them into one Product.

const pindakaas = (store: SourceListing['store'], priceCents: number) =>
  aListing({ store, name: 'Calvé Pindakaas', sizeText: '350 g', priceCents });
const hagel = (store: SourceListing['store'], priceCents: number) =>
  aListing({ store, name: 'De Ruijter Hagelslag puur', sizeText: '390 g', priceCents });

const catalogue = [
  pindakaas('jumbo', 299),
  pindakaas('ah', 319),
  pindakaas('dirk', 339),
  hagel('jumbo', 279),
  hagel('dirk', 289),
  hagel('ah', 309),
];

type Api = ReturnType<typeof createTestApp>;

async function aShopperWithList(): Promise<{ api: Api; pindakaasId: number; hagelId: number }> {
  const api = createTestApp({ listings: catalogue });
  await api.post('/api/catalogue/import');
  // These prices differ by less than the move threshold. Without it every Item goes to its cheapest
  // Store, so these tests see rejections alone (the threshold: store-assignment.test.ts).
  await api.patch('/api/settings', { moveThresholdCents: 0 });
  const pindakaasId = await addToList(api, 'pindakaas');
  const hagelId = await addToList(api, 'hagelslag');
  return { api, pindakaasId, hagelId };
}

async function addToList(api: Api, query: string): Promise<number> {
  const res = await api.get(`/api/search?q=${encodeURIComponent(query)}`);
  const [first] = res.body.results as Array<{ id: number }>;
  if (!first) throw new Error(`nothing found for ${query}`);
  return (await api.post('/api/list/items', { listingId: first.id })).body.id;
}

interface ItemView {
  itemId: number;
  best: { listingId: number; store: { code: string } };
  options: Array<{ listingId: number; store: { code: string } }>;
}

function itemOf(trip: { items: ItemView[] }, itemId: number): ItemView {
  const item = trip.items.find((i) => i.itemId === itemId);
  if (!item) throw new Error(`Item ${itemId} is not on the Trip`);
  return item;
}

const storesOf = (item: ItemView) => item.options.map((o) => o.store.code);

describe('Rejecting an option', () => {
  it('shows the next best option for that Item', async () => {
    const { api, pindakaasId } = await aShopperWithList();
    const trip = (await api.post('/api/trips')).body;
    const jumbo = itemOf(trip, pindakaasId).best;
    expect(jumbo.store.code).toBe('jumbo');

    const res = await api.post(`/api/trips/${trip.id}/items/${pindakaasId}/rejections`, {
      listingId: jumbo.listingId,
    });

    expect(res.status).toBe(200);
    const item = itemOf(res.body, pindakaasId);
    expect(item.best.store.code).toBe('ah');
    expect(storesOf(item)).toEqual(['ah', 'dirk']);
  });

  it('records the rejection on the Trip, and can take it back', async () => {
    const { api, pindakaasId } = await aShopperWithList();
    const trip = (await api.post('/api/trips')).body;
    const jumbo = itemOf(trip, pindakaasId).best;
    await api.post(`/api/trips/${trip.id}/items/${pindakaasId}/rejections`, { listingId: jumbo.listingId });

    const shown = (await api.get(`/api/trips/${trip.id}`)).body;
    expect(shown.rejectedOptions).toEqual([
      { itemId: pindakaasId, listingId: jumbo.listingId, store: { code: 'jumbo', name: 'Jumbo' }, name: 'Calvé Pindakaas' },
    ]);
    expect(itemOf(shown, pindakaasId).best.store.code).toBe('ah');

    const restored = await api.delete(`/api/trips/${trip.id}/items/${pindakaasId}/rejections/${jumbo.listingId}`);
    expect(restored.body.rejectedOptions).toEqual([]);
    expect(itemOf(restored.body, pindakaasId).best.store.code).toBe('jumbo');
  });

  it('only affects that Item', async () => {
    const { api, pindakaasId, hagelId } = await aShopperWithList();
    const trip = (await api.post('/api/trips')).body;
    const jumbo = itemOf(trip, pindakaasId).best;

    const res = await api.post(`/api/trips/${trip.id}/items/${pindakaasId}/rejections`, { listingId: jumbo.listingId });

    expect(itemOf(res.body, hagelId).best.store.code).toBe('jumbo');
  });

  it('puts the Item in "not matched" once every option is rejected', async () => {
    const { api, pindakaasId } = await aShopperWithList();
    const trip = (await api.post('/api/trips')).body;
    let res = trip;
    for (const option of itemOf(trip, pindakaasId).options) {
      res = (await api.post(`/api/trips/${trip.id}/items/${pindakaasId}/rejections`, { listingId: option.listingId }))
        .body;
    }
    expect(res.notMatched).toEqual([expect.objectContaining({ itemId: pindakaasId, reason: 'rejected' })]);
  });

  it('is kept when the Trip is confirmed', async () => {
    const { api, pindakaasId } = await aShopperWithList();
    const trip = (await api.post('/api/trips')).body;
    await api.post(`/api/trips/${trip.id}/items/${pindakaasId}/rejections`, {
      listingId: itemOf(trip, pindakaasId).best.listingId,
    });

    const confirmed = await api.post(`/api/trips/${trip.id}/confirm`);
    expect(itemOf(confirmed.body, pindakaasId).best.store.code).toBe('ah');
  });

  it('refuses a Listing that is not an option for the Item', async () => {
    const { api, pindakaasId, hagelId } = await aShopperWithList();
    const trip = (await api.post('/api/trips')).body;
    const hagelListing = itemOf(trip, hagelId).best.listingId;

    const res = await api.post(`/api/trips/${trip.id}/items/${pindakaasId}/rejections`, { listingId: hagelListing });
    expect(res.status).toBe(400);
  });

  it('is 404 for an Item not on the Trip', async () => {
    const { api } = await aShopperWithList();
    const trip = (await api.post('/api/trips')).body;
    const res = await api.post(`/api/trips/${trip.id}/items/9999/rejections`, { listingId: 1 });
    expect(res.status).toBe(404);
  });
});

describe('Excluding a Store', () => {
  it('says an Item is not matched because its only Store is excluded', async () => {
    const api = createTestApp({ listings: [hagel('dirk', 289)] });
    await api.post('/api/catalogue/import');
    const itemId = await addToList(api, 'hagelslag');
    const trip = (await api.post('/api/trips')).body;

    const res = await api.post(`/api/trips/${trip.id}/excluded-stores`, { store: 'dirk' });

    expect(res.body.notMatched).toEqual([
      expect.objectContaining({ itemId, reason: 'excluded_store', soldAt: [{ code: 'dirk', name: 'Dirk' }] }),
    ]);
  });

  it('recalculates every Item without it', async () => {
    const { api, pindakaasId, hagelId } = await aShopperWithList();
    const trip = (await api.post('/api/trips')).body;
    expect(itemOf(trip, pindakaasId).best.store.code).toBe('jumbo');
    expect(itemOf(trip, hagelId).best.store.code).toBe('jumbo');

    const res = await api.post(`/api/trips/${trip.id}/excluded-stores`, { store: 'jumbo' });

    expect(res.status).toBe(200);
    expect(res.body.excludedStores).toEqual([{ code: 'jumbo', name: 'Jumbo' }]);
    expect(storesOf(itemOf(res.body, pindakaasId))).toEqual(['ah', 'dirk']);
    expect(itemOf(res.body, pindakaasId).best.store.code).toBe('ah');
    expect(storesOf(itemOf(res.body, hagelId))).toEqual(['dirk', 'ah']);
    expect(itemOf(res.body, hagelId).best.store.code).toBe('dirk');
  });

  it('can be taken back', async () => {
    const { api, hagelId } = await aShopperWithList();
    const trip = (await api.post('/api/trips')).body;
    await api.post(`/api/trips/${trip.id}/excluded-stores`, { store: 'jumbo' });

    const res = await api.delete(`/api/trips/${trip.id}/excluded-stores/jumbo`);

    expect(res.body.excludedStores).toEqual([]);
    expect(itemOf(res.body, hagelId).best.store.code).toBe('jumbo');
  });

  it('keeps the Store off every Store list once confirmed', async () => {
    const { api } = await aShopperWithList();
    const trip = (await api.post('/api/trips')).body;
    await api.post(`/api/trips/${trip.id}/excluded-stores`, { store: 'jumbo' });

    const confirmed = await api.post(`/api/trips/${trip.id}/confirm`);
    expect(confirmed.body.storeLists.map((l: { store: { code: string } }) => l.store.code)).toEqual(['ah', 'dirk']);
  });

  it('refuses an unknown Store', async () => {
    const { api } = await aShopperWithList();
    const trip = (await api.post('/api/trips')).body;
    const res = await api.post(`/api/trips/${trip.id}/excluded-stores`, { store: 'plus' });
    expect(res.status).toBe(400);
  });
});

describe('Rejections and exclusions belong to one Trip', () => {
  it('a new Trip has neither', async () => {
    const { api, pindakaasId, hagelId } = await aShopperWithList();
    const first = (await api.post('/api/trips')).body;
    await api.post(`/api/trips/${first.id}/items/${pindakaasId}/rejections`, {
      listingId: itemOf(first, pindakaasId).best.listingId,
    });
    await api.post(`/api/trips/${first.id}/excluded-stores`, { store: 'dirk' });
    await api.post(`/api/trips/${first.id}/confirm`);
    await api.post(`/api/trips/${first.id}/close`);

    // Closing took both Items off the List; they are wanted again.
    const nextPindakaasId = await addToList(api, 'pindakaas');
    const nextHagelId = await addToList(api, 'hagelslag');
    const next = (await api.post('/api/trips')).body;

    expect(next.rejectedOptions).toEqual([]);
    expect(next.excludedStores).toEqual([]);
    expect(storesOf(itemOf(next, nextPindakaasId))).toEqual(['jumbo', 'ah', 'dirk']);
    expect(storesOf(itemOf(next, nextHagelId))).toEqual(['jumbo', 'dirk', 'ah']);
  });

  it('cannot change once the Trip is confirmed', async () => {
    const { api, pindakaasId } = await aShopperWithList();
    const trip = (await api.post('/api/trips')).body;
    await api.post(`/api/trips/${trip.id}/confirm`);

    const rejected = await api.post(`/api/trips/${trip.id}/items/${pindakaasId}/rejections`, {
      listingId: itemOf(trip, pindakaasId).best.listingId,
    });
    const excluded = await api.post(`/api/trips/${trip.id}/excluded-stores`, { store: 'jumbo' });
    expect([rejected.status, excluded.status]).toEqual([409, 409]);
  });
});
