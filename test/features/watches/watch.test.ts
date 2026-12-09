import { describe, expect, it } from 'vitest';
import type { Connector, SourceListing } from '../../../src/price-sources/price-source.ts';
import { aListing, anOffer, FakeConnector } from '../../support/fake-price-source.ts';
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

const halfOff = anOffer(boter, { mechanism: { kind: 'straight_price', priceCents: 199 }, description: 'voor 1.99' });
const melkOffer = anOffer(melk, { mechanism: { kind: 'n_plus_m_free', buy: 1, free: 1 }, description: '1+1 gratis' });

async function onOffer(api: Api) {
  return (await api.get('/api/watches/on-offer')).body;
}

describe('Watched Products on Offer (the banner)', () => {
  it('counts only the Watched Products with an Offer, and links to their Offers', async () => {
    const ah = new FakeConnector('ah', [boter, melk], [halfOff, melkOffer]);
    const api = await aShopper({ connectors: [ah] });
    const { listingId } = await addToList(api, 'botergoud');
    await addToList(api, 'halfvolle');
    await api.post('/api/offers/fetch');
    expect(await onOffer(api)).toEqual({ count: 0, products: [] });

    await api.put(`/api/watches/${listingId}`, { watched: true });

    expect(await onOffer(api)).toEqual({
      count: 1,
      products: [
        expect.objectContaining({
          listingId,
          name: 'Campina Botergoud gezouten',
          offers: [
            expect.objectContaining({
              listingId,
              store: { code: 'ah', name: 'AH' },
              priceCents: 355,
              url: boter.url,
              description: 'voor 1.99',
              validUntil: '2026-12-13',
              loyaltyCard: 'bonuskaart',
            }),
          ],
        }),
      ],
    });
  });

  it('counts an automatic Watch, and drops it once turned off', async () => {
    const ah = new FakeConnector('ah', [boter], [halfOff]);
    const api = await aShopper({ connectors: [ah] });
    await buy(api, 'botergoud');
    const listingId = await buy(api, 'botergoud');
    await api.post('/api/offers/fetch');
    expect((await onOffer(api)).products).toHaveLength(1);

    await api.put(`/api/watches/${listingId}`, { watched: false });

    expect((await onOffer(api)).products).toHaveLength(0);
  });

  it('counts Items on the List, not Watched Products with no Item on the List', async () => {
    const ah = new FakeConnector('ah', [boter], [halfOff]);
    const api = await aShopper({ connectors: [ah] });
    await buy(api, 'botergoud');
    await buy(api, 'botergoud');
    await api.post('/api/offers/fetch');

    // Watched automatically and on Offer, but nothing on the List asks for it.
    const bought = await onOffer(api);
    expect(bought.products).toHaveLength(1);
    expect(bought.count).toBe(0);

    await addToList(api, 'botergoud');
    expect((await onOffer(api)).count).toBe(1);
  });

  it('counts an Offer at any Store that sells the Watched Product, once per Product', async () => {
    const boterAtDirk = { ...boter, store: 'dirk' as const, storeListingId: '1341' };
    const dirkOffer = anOffer(boterAtDirk, { mechanism: { kind: 'straight_price', priceCents: 249 } });
    const dirk = new FakeConnector('dirk', [boterAtDirk], [dirkOffer]);
    const ah = new FakeConnector('ah', [boter], [halfOff]);
    const api = await aShopper({ listings: [boter, boterAtDirk], connectors: [ah, dirk] });
    const { listingId } = await addToList(api, 'botergoud');
    await api.put(`/api/watches/${listingId}`, { watched: true });

    await api.post('/api/offers/fetch');

    const banner = await onOffer(api);
    expect(banner.count).toBe(1);
    expect(banner.products[0].offers.map((o: { store: { code: string } }) => o.store.code).sort()).toEqual(['ah', 'dirk']);
  });

  it('no longer counts an Offer after its last day', async () => {
    const api = await aShopper({ connectors: [new FakeConnector('ah', [boter], [halfOff])] });
    const { listingId } = await addToList(api, 'botergoud');
    await api.put(`/api/watches/${listingId}`, { watched: true });
    await api.post('/api/offers/fetch');

    api.clock.set('2026-12-14T09:00:00Z');

    expect((await onOffer(api)).count).toBe(0);
  });
});

describe('Alert evaluation after the daily Offer fetch', () => {
  it('reports the Watched Products on Offer, the same on a re-run', async () => {
    const api = await aShopper({ connectors: [new FakeConnector('ah', [boter], [halfOff])] });
    const { listingId } = await addToList(api, 'botergoud');
    await api.put(`/api/watches/${listingId}`, { watched: true });

    const first = (await api.post('/api/offers/fetch')).body;
    const second = (await api.post('/api/offers/fetch')).body;

    expect(first.watchedOnOffer).toEqual((await onOffer(api)).products);
    expect(first.watchedOnOffer).toHaveLength(1);
    expect(second.watchedOnOffer).toEqual(first.watchedOnOffer);
    expect((await watches(api))).toHaveLength(1);
  });

  it('keeps fetching Offers for a Watched Product no Item names any more', async () => {
    const roomboter = aListing({ store: 'ah', name: 'Lurpak Ongezouten', priceCents: 329, sizeText: '200 g' });
    const api = await aShopper({ listings: [boter, roomboter], connectors: [new FakeConnector('ah', [boter], [halfOff])] });
    const { itemId, listingId } = await addToList(api, 'botergoud');
    await api.put(`/api/watches/${listingId}`, { watched: true });
    const [lurpak] = (await api.get('/api/search?q=lurpak')).body.results;
    await api.put(`/api/list/items/${itemId}/product`, { listingId: lurpak.id });

    await api.post('/api/offers/fetch');

    expect((await onOffer(api)).products).toHaveLength(1);
  });
});
