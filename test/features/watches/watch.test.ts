import { describe, expect, it } from 'vitest';
import type { Connector, SourceListing } from '../../../src/price-sources/price-source.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const boter = aListing({ store: 'ah', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' });
const melk = aListing({ store: 'ah', name: 'Campina Halfvolle melk', priceCents: 149, sizeText: '1 l' });

type Api = ReturnType<typeof createTestApp>;

async function aShopper(options: { listings?: SourceListing[]; connectors?: Connector[] } = {}): Promise<Api> {
  const api = createTestApp({ listings: [boter, melk], ...options });
  await api.post('/api/catalogue/import');
  return api;
}

async function addToList(api: Api, query: string): Promise<{ itemId: number; listingId: number }> {
  const [found] = (await api.get(`/api/search?q=${encodeURIComponent(query)}`)).body.results;
  const added = await api.post('/api/list/items', { listingId: found.id });
  return { itemId: added.body.id, listingId: found.id };
}

async function watches(api: Api) {
  return (await api.get('/api/watches')).body.watches;
}

describe('Watching an Item by hand', () => {
  it('watches an Item, and unwatches it again', async () => {
    const api = await aShopper();
    const { itemId, listingId } = await addToList(api, 'botergoud');
    expect(await watches(api)).toEqual([]);

    const watched = await api.put(`/api/watches/${listingId}`, { watched: true });

    expect(watched.status).toBe(200);
    expect(await watches(api)).toEqual([
      expect.objectContaining({ listingId, name: 'Campina Botergoud gezouten', source: 'manual', itemIds: [itemId], offers: [] }),
    ]);

    await api.put(`/api/watches/${listingId}`, { watched: false });
    expect(await watches(api)).toEqual([]);
  });

  it('keeps the Watch when the Item leaves the List', async () => {
    const api = await aShopper();
    const { itemId, listingId } = await addToList(api, 'botergoud');
    await api.put(`/api/watches/${listingId}`, { watched: true });

    await api.delete(`/api/list/items/${itemId}`);

    expect(await watches(api)).toEqual([expect.objectContaining({ listingId, itemIds: [] })]);
  });

  it('refuses an unknown Listing or a missing watched flag', async () => {
    const api = await aShopper();
    const { listingId } = await addToList(api, 'botergoud');

    expect((await api.put('/api/watches/9999', { watched: true })).status).toBe(404);
    expect((await api.put(`/api/watches/${listingId}`, {})).status).toBe(400);
  });
});

/** Shops a Trip for the List as it is, ticking off the given Items, and closes it. */
async function shop(api: Api, tickedItemIds: number[]): Promise<void> {
  const tripId = (await api.post('/api/trips')).body.id;
  await api.post(`/api/trips/${tripId}/confirm`);
  for (const itemId of tickedItemIds) await api.patch(`/api/trips/${tripId}/items/${itemId}`, { ticked: true });
  await api.post(`/api/trips/${tripId}/close`);
}

async function buy(api: Api, query: string): Promise<number> {
  const { itemId, listingId } = await addToList(api, query);
  await shop(api, [itemId]);
  return listingId;
}

describe('Automatic Watch', () => {
  it('watches a Product bought twice in the last 8 weeks', async () => {
    const api = await aShopper();
    const listingId = await buy(api, 'botergoud');
    expect(await watches(api)).toEqual([]);

    api.clock.advanceDays(7);
    await buy(api, 'botergoud');

    expect(await watches(api)).toEqual([expect.objectContaining({ listingId, source: 'automatic', itemIds: [] })]);
  });

  it('counts a purchase exactly 8 weeks old, and not an older one', async () => {
    const api = await aShopper();
    await buy(api, 'botergoud');
    api.clock.advanceDays(7);
    await buy(api, 'botergoud');

    api.clock.advanceDays(49);
    expect(await watches(api)).toHaveLength(1);
    api.clock.advanceDays(1);
    expect(await watches(api)).toEqual([]);
  });

  it('does not count an Item left unticked', async () => {
    const api = await aShopper();
    await buy(api, 'botergoud');
    await addToList(api, 'botergoud');

    await shop(api, []);

    expect(await watches(api)).toEqual([]);
  });

  it('stays off once turned off, however often the Product is bought, until watched by hand', async () => {
    const api = await aShopper();
    await buy(api, 'botergoud');
    const listingId = await buy(api, 'botergoud');

    await api.put(`/api/watches/${listingId}`, { watched: false });
    expect(await watches(api)).toEqual([]);
    await buy(api, 'botergoud');
    expect(await watches(api)).toEqual([]);

    await api.put(`/api/watches/${listingId}`, { watched: true });
    expect(await watches(api)).toEqual([expect.objectContaining({ listingId, source: 'manual' })]);
  });
});
