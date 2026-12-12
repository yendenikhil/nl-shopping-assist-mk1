import { describe, expect, it } from 'vitest';
import type { SourceListing } from '../../../src/price-sources/price-source.ts';
import { aListing, anOffer, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// The List's Price check (#68): "Check prices" on the List checks every Item's Listings, Picked or
// not, on the Trip or not, and replans the unticked part of the open Trip from what it found.

/** Goods only Jumbo sells, each at €1,00 in the catalogue imported on 8 December. */
function jumboGoods(count: number): SourceListing[] {
  return Array.from({ length: count }, (_, i) =>
    aListing({ store: 'jumbo', storeListingId: `${i + 1}PAK`, name: `Product ${String.fromCharCode(65 + i)}`, priceCents: 100 }),
  );
}

/** The same goods as Jumbo's server answers today: every price down to €0,80. */
const cheaper = (listings: SourceListing[]) => listings.map((listing) => ({ ...listing, priceCents: 80 }));

type Api = ReturnType<typeof createTestApp>;

/** A shopper with these goods on the List, in order, none of them Picked. */
async function aShopperWith(goods: SourceListing[], connectors: FakeConnector[]): Promise<Api> {
  const api = createTestApp({ listings: goods, connectors });
  await api.post('/api/catalogue/import');
  for (const listing of goods) {
    const found = (await api.get(`/api/search?q=${encodeURIComponent(listing.name)}`)).body.results as Array<{
      id: number;
      store: { code: string };
    }>;
    const { id } = found.find((r) => r.store.code === listing.store)!;
    await api.post('/api/list/items', { listingId: id });
  }
  await api.post('/api/list/picked', { picked: false });
  return api;
}

async function listItems(api: Api): Promise<Array<{ id: number; name: string } & Record<string, any>>> {
  return (await api.get('/api/list')).body.items;
}

/** The price the List shows for each Item, by its name. */
async function listPrices(api: Api): Promise<Record<string, number>> {
  const items = await listItems(api);
  return Object.fromEntries(items.map((item) => [item.product.name, item.product.priceCents]));
}

const checkPrices = (api: Api) => api.post('/api/list/price-check');

describe('Check prices on the List', () => {
  it("checks every Item's Listings, Picked or not, and says when", async () => {
    const goods = jumboGoods(3);
    const jumbo = new FakeConnector('jumbo', cheaper(goods));
    const api = await aShopperWith(goods, [jumbo]);
    api.clock.set(new Date('2026-12-09T14:02:00Z'));

    const res = await checkPrices(api);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      checkedAt: '2026-12-09T14:02:00.000Z',
      trip: null,
      stores: [{ store: { code: 'jumbo', name: 'Jumbo' }, checked: 3, unchecked: 0 }],
    });
    expect(await listPrices(api)).toEqual({ 'Product A': 80, 'Product B': 80, 'Product C': 80 });
  });

  it('checks Picked Items and Items on the Trip first', async () => {
    const goods = jumboGoods(5);
    const jumbo = new FakeConnector('jumbo', cheaper(goods)).inBatchesOf(1);
    const api = await aShopperWith(goods, [jumbo]);
    const [, , , d, e] = await listItems(api);
    await api.patch(`/api/list/items/${e!.id}`, { picked: true });
    await api.post('/api/trips');
    await api.patch(`/api/list/items/${d!.id}`, { picked: true });
    jumbo.requestedRefs.splice(0);

    await checkPrices(api);

    expect(jumbo.requestedRefs.map((batch) => batch.map((ref) => ref.storeListingId))).toEqual([
      ['4PAK'],
      ['5PAK'],
      ['1PAK'],
      ['2PAK'],
      ['3PAK'],
    ]);
  });

  it("checks the other Pack sizes Upsize suggestions compare with last, after every Item's own Listings", async () => {
    const hagel = aListing({ store: 'jumbo', storeListingId: 'hagel-400', name: 'De Ruijter Hagelslag', priceCents: 300, sizeText: '400 g' });
    const hagelXl = aListing({ store: 'jumbo', storeListingId: 'hagel-800', name: 'De Ruijter Hagelslag', priceCents: 560, sizeText: '800 g' });
    const pinda = aListing({ store: 'jumbo', storeListingId: 'pinda-350', name: 'Calvé Pindakaas', priceCents: 339, sizeText: '350 g' });
    const jumbo = new FakeConnector('jumbo', [hagel, hagelXl, pinda]).inBatchesOf(1);
    const api = createTestApp({ listings: [hagel, hagelXl, pinda], connectors: [jumbo] });
    await api.post('/api/catalogue/import');
    for (const [query, size] of [['hagelslag', '400 g'], ['pindakaas', '350 g']]) {
      const found = (await api.get(`/api/search?q=${query}`)).body.results as Array<{ id: number; sizeText: string }>;
      await api.post('/api/list/items', { listingId: found.find((r) => r.sizeText === size)!.id });
    }
    await api.post('/api/list/picked', { picked: false });
    jumbo.requestedRefs.splice(0);

    await checkPrices(api);

    expect(jumbo.requestedRefs.map((batch) => batch.map((ref) => ref.storeListingId))).toEqual([
      ['hagel-400'],
      ['pinda-350'],
      ['hagel-800'],
    ]);
  });

  it('gives a Store longer for a longer List: 10 s plus 1,5 s for each batch after the first', async () => {
    // 8 batches of 2 s each: 16 s, past Validation's 10 s but within the List's 20,5 s.
    const goods = jumboGoods(8);
    const jumbo = new FakeConnector('jumbo', cheaper(goods)).inBatchesOf(1);
    const api = await aShopperWith(goods, [jumbo]);
    jumbo.takingSecondsPerBatch(2, api.clock);

    const res = await checkPrices(api);

    expect(res.body.stores).toEqual([{ store: { code: 'jumbo', name: 'Jumbo' }, checked: 8, unchecked: 0 }]);
    expect(Object.values(await listPrices(api))).toEqual([80, 80, 80, 80, 80, 80, 80, 80]);
  });

  it('says for each Store how many prices it could not check, keeping what a Store answered in time', async () => {
    const jumboItems = jumboGoods(3);
    const appel = aListing({ store: 'ah', storeListingId: 'wi9', name: 'Elstar appels', priceCents: 249 });
    const ah = new FakeConnector('ah', [{ ...appel, priceCents: 199 }]);
    const jumbo = new FakeConnector('jumbo', cheaper(jumboItems)).inBatchesOf(1);
    const api = await aShopperWith([appel, ...jumboItems], [ah, jumbo]);
    jumbo.stallingAfter(1, api.clock);

    const res = await checkPrices(api);

    expect(res.status).toBe(200);
    expect(res.body.stores).toEqual([
      { store: { code: 'ah', name: 'AH' }, checked: 1, unchecked: 0 },
      { store: { code: 'jumbo', name: 'Jumbo' }, checked: 1, unchecked: 2 },
    ]);
    expect(await listPrices(api)).toEqual({ 'Elstar appels': 199, 'Product A': 80, 'Product B': 100, 'Product C': 100 });
  });

  it('gives a Store at most 30 s, and reports the prices it could not check', async () => {
    // 20 batches of 2 s each: 38,5 s by the rule, capped at 30 s, so 15 batches answer in time.
    const goods = jumboGoods(20);
    const jumbo = new FakeConnector('jumbo', cheaper(goods)).inBatchesOf(1);
    const api = await aShopperWith(goods, [jumbo]);
    jumbo.takingSecondsPerBatch(2, api.clock);

    const res = await checkPrices(api);

    expect(res.status).toBe(200);
    expect(res.body.stores).toEqual([{ store: { code: 'jumbo', name: 'Jumbo' }, checked: 15, unchecked: 5 }]);
    const prices = Object.values(await listPrices(api));
    expect(prices.filter((price) => price === 80)).toHaveLength(15);
    expect(prices.filter((price) => price === 100)).toHaveLength(5);
    expect((await api.get('/api/connectors')).body.broken).toEqual([]);
  });
});

const boterAh = aListing({ store: 'ah', storeListingId: 'wi1', name: 'Campina Botergoud ongezouten', priceCents: 465, sizeText: '250 g' });
const boterDirk = aListing({ store: 'dirk', storeListingId: '18278', name: 'Campina Botergoud ongezouten', priceCents: 455, sizeText: '250 g' });
const melkAh = aListing({ store: 'ah', storeListingId: 'wi2', name: 'Arla Halfvolle melk', priceCents: 149, sizeText: '1 l' });
const kaasAh = aListing({ store: 'ah', storeListingId: 'wi3', name: 'Beemster Kaas belegen', priceCents: 599, sizeText: '500 g' });

/** A shopper out shopping: boter (at Dirk), melk and kaas (at AH) on a confirmed Trip, the kaas ticked. */
async function aShopperOnATrip() {
  const ah = new FakeConnector('ah', [boterAh, melkAh, kaasAh]);
  const dirk = new FakeConnector('dirk', [boterDirk]);
  const api = createTestApp({ listings: [boterAh, boterDirk, melkAh, kaasAh], connectors: [ah, dirk] });
  await api.post('/api/catalogue/import');
  await api.patch('/api/settings', { storeCap: 2, moveThresholdCents: 0 });
  const ids: Record<string, number> = {};
  for (const query of ['botergoud', 'halfvolle melk', 'kaas belegen']) {
    const [found] = (await api.get(`/api/search?q=${encodeURIComponent(query)}`)).body.results;
    ids[query] = (await api.post('/api/list/items', { listingId: found.id })).body.id;
  }
  const trip = await api.post('/api/trips');
  await api.post(`/api/trips/${trip.body.id}/confirm`);
  await api.patch(`/api/trips/${trip.body.id}/items/${ids['kaas belegen']}`, { ticked: true });
  ah.requestedRefs.splice(0);
  dirk.requestedRefs.splice(0);
  return { api, ah, dirk, tripId: trip.body.id as number };
}

/** Where each Item on the Trip is bought and at what Effective price, by name. */
async function storeListItems(api: Api, tripId: number) {
  const trip = (await api.get(`/api/trips/${tripId}`)).body;
  return Object.fromEntries(
    trip.storeLists.flatMap((list: any) =>
      list.items.map((item: any) => [item.name, { store: list.store.code, price: item.option.effectivePriceCents, ticked: item.ticked }]),
    ),
  );
}

describe('Check prices on the List with a Trip open', () => {
  it('replans the unticked part of the Trip and counts the Items that changed', async () => {
    const { api, ah, dirk, tripId } = await aShopperOnATrip();
    // The next day AH puts the boter on Offer, and the kaas gets dearer.
    api.clock.advanceDays(1);
    ah.offers = [anOffer(boterAh, { mechanism: { kind: 'straight_price', priceCents: 299 } })];
    ah.listings = [boterAh, melkAh, { ...kaasAh, priceCents: 699 }];

    const res = await checkPrices(api);

    expect(res.body.trip).toEqual({ id: tripId, changedItems: 1 });
    expect(await storeListItems(api, tripId)).toEqual({
      'Campina Botergoud ongezouten': { store: 'ah', price: 299, ticked: false },
      'Arla Halfvolle melk': { store: 'ah', price: 149, ticked: false },
      'Beemster Kaas belegen': { store: 'ah', price: 599, ticked: true },
    });
    // One Price check: the Trip is replanned from it, not fetched a second time.
    expect(ah.requestedRefs).toHaveLength(1);
    expect(dirk.requestedRefs).toHaveLength(1);
  });

  it('counts an Item whose price changed at the same Store', async () => {
    const { api, ah, tripId } = await aShopperOnATrip();
    ah.listings = [boterAh, { ...melkAh, priceCents: 139 }, kaasAh];

    const res = await checkPrices(api);

    expect(res.body.trip).toEqual({ id: tripId, changedItems: 1 });
  });

  it('counts the changes on a draft Trip too', async () => {
    const goods = jumboGoods(3);
    const jumbo = new FakeConnector('jumbo', goods);
    const api = await aShopperWith(goods, [jumbo]);
    await api.post('/api/list/picked', { picked: true });
    const draft = await api.post('/api/trips');
    jumbo.listings = [{ ...goods[0]!, priceCents: 90 }, goods[1]!, goods[2]!];

    const res = await checkPrices(api);

    expect(res.body.trip).toEqual({ id: draft.body.id, changedItems: 1 });
  });
});

