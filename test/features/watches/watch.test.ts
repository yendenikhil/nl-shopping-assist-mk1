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

async function putOnFallback(api: Api, itemId: number, query: string): Promise<number> {
  const [found] = (await api.get(`/api/search?q=${encodeURIComponent(query)}`)).body.results;
  await api.patch(`/api/list/items/${itemId}`, { fallbackListingId: found.id });
  return found.id;
}

describe('The whole List is watched', () => {
  it('watches every Item on the List, Picked or not, with no Watch button or endpoint', async () => {
    const api = await aShopper();
    expect(await watches(api)).toEqual([]);
    const { itemId, listingId } = await addToList(api, 'botergoud');
    const other = await addToList(api, 'halfvolle');
    await api.patch(`/api/list/items/${other.itemId}`, { picked: false });

    expect(await watches(api)).toEqual([
      expect.objectContaining({ listingId, name: 'Campina Botergoud gezouten', itemIds: [itemId], offers: [] }),
      expect.objectContaining({ listingId: other.listingId, itemIds: [other.itemId] }),
    ]);
    expect((await watches(api))[0]).not.toHaveProperty('source');
  });

  it('watches an Item\'s fallback Product too', async () => {
    const api = await aShopper();
    const { itemId } = await addToList(api, 'botergoud');
    const fallbackId = await putOnFallback(api, itemId, 'halfvolle');

    expect(await watches(api)).toEqual([
      expect.objectContaining({ itemIds: [itemId] }),
      expect.objectContaining({ listingId: fallbackId, itemIds: [itemId] }),
    ]);
  });

  it('stops watching a Product when its Item leaves the List', async () => {
    const api = await aShopper();
    const { itemId } = await addToList(api, 'botergoud');

    await api.delete(`/api/list/items/${itemId}`);

    expect(await watches(api)).toEqual([]);
  });

  it('does not watch a Product merely because it was bought', async () => {
    const api = await aShopper();
    const { itemId } = await addToList(api, 'botergoud');
    const tripId = (await api.post('/api/trips')).body.id;
    await api.post(`/api/trips/${tripId}/confirm`);
    await api.patch(`/api/trips/${tripId}/items/${itemId}`, { ticked: true });
    await api.post(`/api/trips/${tripId}/close`);
    await api.delete(`/api/list/items/${itemId}`);
    api.clock.advanceDays(7);

    expect(await watches(api)).toEqual([]);
  });
});

const halfOff = anOffer(boter, { mechanism: { kind: 'straight_price', priceCents: 199 }, description: 'voor 1.99' });
const melkOffer = anOffer(melk, { mechanism: { kind: 'n_plus_m_free', buy: 1, free: 1 }, description: '1+1 gratis' });

async function onOffer(api: Api) {
  return (await api.get('/api/watches/on-offer')).body;
}

describe('Watched Products on Offer (the banner)', () => {
  it('counts the List Items with an Offer, Picked or not, and links to their Offers', async () => {
    const ah = new FakeConnector('ah', [boter, melk], [halfOff]);
    const api = await aShopper({ connectors: [ah] });
    const { itemId, listingId } = await addToList(api, 'botergoud');
    await addToList(api, 'halfvolle');
    await api.patch(`/api/list/items/${itemId}`, { picked: false });
    await api.post('/api/offers/fetch');

    expect(await onOffer(api)).toEqual({
      count: 1,
      products: [
        expect.objectContaining({
          listingId,
          name: 'Campina Botergoud gezouten',
          itemIds: [itemId],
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

  it('counts an Item whose fallback Product is on Offer', async () => {
    const api = await aShopper({ connectors: [new FakeConnector('ah', [boter, melk], [melkOffer])] });
    const { itemId } = await addToList(api, 'botergoud');
    await putOnFallback(api, itemId, 'halfvolle');
    await api.post('/api/offers/fetch');

    const banner = await onOffer(api);

    expect(banner.count).toBe(1);
    expect(banner.products).toEqual([expect.objectContaining({ name: 'Campina Halfvolle melk', itemIds: [itemId] })]);
  });

  it('counts an Item once when both its Products are on Offer', async () => {
    const api = await aShopper({ connectors: [new FakeConnector('ah', [boter, melk], [halfOff, melkOffer])] });
    const { itemId } = await addToList(api, 'botergoud');
    await putOnFallback(api, itemId, 'halfvolle');
    await api.post('/api/offers/fetch');

    const banner = await onOffer(api);

    expect(banner.products).toHaveLength(2);
    expect(banner.count).toBe(1);
  });

  it('does not count a Product that is on Offer but not on the List, or an Item taken off the List', async () => {
    const api = await aShopper({ connectors: [new FakeConnector('ah', [boter], [halfOff])] });
    await api.post('/api/offers/fetch');
    expect(await onOffer(api)).toEqual({ count: 0, products: [] });

    const { itemId } = await addToList(api, 'botergoud');
    await api.post('/api/offers/fetch');
    expect((await onOffer(api)).count).toBe(1);

    await api.delete(`/api/list/items/${itemId}`);
    expect(await onOffer(api)).toEqual({ count: 0, products: [] });
  });

  it('counts an Offer at any Store that sells the watched Product, once per Product', async () => {
    const boterAtDirk = { ...boter, store: 'dirk' as const, storeListingId: '1341' };
    const dirkOffer = anOffer(boterAtDirk, { mechanism: { kind: 'straight_price', priceCents: 249 } });
    const dirk = new FakeConnector('dirk', [boterAtDirk], [dirkOffer]);
    const ah = new FakeConnector('ah', [boter], [halfOff]);
    const api = await aShopper({ listings: [boter, boterAtDirk], connectors: [ah, dirk] });
    await addToList(api, 'botergoud');

    await api.post('/api/offers/fetch');

    const banner = await onOffer(api);
    expect(banner.count).toBe(1);
    expect(banner.products[0].offers.map((o: { store: { code: string } }) => o.store.code).sort()).toEqual(['ah', 'dirk']);
  });

  it('no longer counts an Offer after its last day', async () => {
    const api = await aShopper({ connectors: [new FakeConnector('ah', [boter], [halfOff])] });
    await addToList(api, 'botergoud');
    await api.post('/api/offers/fetch');

    api.clock.set('2026-12-14T09:00:00Z');

    expect((await onOffer(api)).count).toBe(0);
  });
});

describe('Alert evaluation after the daily Offer fetch', () => {
  it('reports the watched Products on Offer, the same on a re-run', async () => {
    const api = await aShopper({ connectors: [new FakeConnector('ah', [boter], [halfOff])] });
    await addToList(api, 'botergoud');

    const first = (await api.post('/api/offers/fetch')).body;
    const second = (await api.post('/api/offers/fetch')).body;

    expect(first.watchedOnOffer).toEqual((await onOffer(api)).products);
    expect(first.watchedOnOffer).toHaveLength(1);
    expect(second.watchedOnOffer).toEqual(first.watchedOnOffer);
    expect(await watches(api)).toHaveLength(1);
  });

  it('keeps watching the fallback Product after the chosen one is swapped', async () => {
    const roomboter = aListing({ store: 'ah', name: 'Lurpak Ongezouten', priceCents: 329, sizeText: '200 g' });
    const api = await aShopper({ listings: [boter, melk, roomboter], connectors: [new FakeConnector('ah', [boter, melk], [melkOffer])] });
    const { itemId } = await addToList(api, 'botergoud');
    await putOnFallback(api, itemId, 'halfvolle');
    const [lurpak] = (await api.get('/api/search?q=lurpak')).body.results;
    await api.put(`/api/list/items/${itemId}/product`, { listingId: lurpak.id });

    await api.post('/api/offers/fetch');

    expect((await onOffer(api)).products).toEqual([expect.objectContaining({ name: 'Campina Halfvolle melk' })]);
  });
});
