import { describe, expect, it } from 'vitest';
import type { SourceListing } from '../../../src/price-sources/price-source.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// Vomar has no source beyond the Baseline catalogue (ADR-0001), which misses most of its range.
const boter = aListing({ store: 'dirk', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' });

type Api = ReturnType<typeof createTestApp>;

async function aShopper(listings: SourceListing[] = [boter]): Promise<Api> {
  const api = createTestApp({ listings });
  await api.post('/api/catalogue/import');
  return api;
}

async function firstHit(api: Api, query: string): Promise<number> {
  const res = await api.get(`/api/search?q=${encodeURIComponent(query)}`);
  const [first] = res.body.results as Array<{ id: number }>;
  if (!first) throw new Error(`nothing found for ${query}`);
  return first.id;
}

describe('Entering a Vomar price by hand', () => {
  it('records the price for a Product the catalogue has no Vomar Listing for', async () => {
    const api = await aShopper();
    const listingId = await firstHit(api, 'botergoud');

    const res = await api.post('/api/hand-entered-prices', { listingId, store: 'vomar', priceCents: 319 });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      store: { code: 'vomar', name: 'Vomar' },
      name: 'Campina Botergoud gezouten',
      packSize: expect.objectContaining({ amount: 250, unit: 'g' }),
      unitPrice: { cents: 1276, per: 'kg' },
      priceCents: 319,
      enteredAt: '2026-12-08T09:00:00.000Z',
      stale: false,
    });
    expect((await api.get('/api/hand-entered-prices')).body.prices).toEqual([res.body]);
  });

  it('replaces the earlier price when entered again', async () => {
    const api = await aShopper();
    const listingId = await firstHit(api, 'botergoud');
    await api.post('/api/hand-entered-prices', { listingId, store: 'vomar', priceCents: 319 });

    api.clock.advanceDays(2);
    await api.post('/api/hand-entered-prices', { listingId, store: 'vomar', priceCents: 299 });

    const { prices } = (await api.get('/api/hand-entered-prices')).body;
    expect(prices).toEqual([expect.objectContaining({ priceCents: 299, enteredAt: '2026-12-10T09:00:00.000Z' })]);
  });

  it('is not shown in search, which lists what the Stores sell', async () => {
    const api = await aShopper();
    await api.post('/api/hand-entered-prices', { listingId: await firstHit(api, 'botergoud'), store: 'vomar', priceCents: 319 });

    const res = await api.get('/api/search?q=botergoud');
    expect(res.body.results.map((r: { store: { code: string } }) => r.store.code)).toEqual(['dirk']);
  });

  it.each([
    ['another Store', { store: 'ah', priceCents: 319 }],
    ['no price', { store: 'vomar' }],
    ['a price that is not whole cents', { store: 'vomar', priceCents: 3.19 }],
    ['a price of zero', { store: 'vomar', priceCents: 0 }],
  ])('refuses %s', async (_, body) => {
    const api = await aShopper();
    const res = await api.post('/api/hand-entered-prices', { listingId: await firstHit(api, 'botergoud'), ...body });
    expect(res.status).toBe(400);
    expect((await api.get('/api/hand-entered-prices')).body.prices).toEqual([]);
  });

  it('refuses an unknown Listing', async () => {
    const api = await aShopper();
    const res = await api.post('/api/hand-entered-prices', { listingId: 999, store: 'vomar', priceCents: 319 });
    expect(res.status).toBe(400);
  });

  it('refuses a Store brand Listing, which is only sold at its own Store', async () => {
    const api = await aShopper([aListing({ store: 'ah', name: 'AH Halfvolle melk', sizeText: '1 l' })]);
    const res = await api.post('/api/hand-entered-prices', { listingId: await firstHit(api, 'halfvolle'), store: 'vomar', priceCents: 99 });
    expect(res.status).toBe(400);
  });
});

describe('Hand-entered and fetched prices side by side', () => {
  const boterAtVomar = aListing({ store: 'vomar', name: 'Campina Botergoud gezouten', priceCents: 349, sizeText: '250 g' });
  type Shown = { priceCents: number; at: string; stale: boolean };
  type Option = {
    store: { code: string };
    priceCents: number;
    handEntered: boolean;
    stale: boolean;
    prices: { fetched: Shown | null; handEntered: Shown | null };
  };

  async function vomarOptions(api: Api): Promise<Option[]> {
    // Validation once, then the open draft: it is planned again from the prices as they are now.
    const open = await api.get('/api/trips/latest');
    const trip = open.status === 200 ? open : await api.post('/api/trips');
    return trip.body.items[0].options.filter((o: Option) => o.store.code === 'vomar');
  }
  async function vomarOption(api: Api): Promise<Option> {
    return (await vomarOptions(api))[0]!;
  }

  /** Botergoud is on the List; Vomar's catalogue price is 3.49. */
  async function withCataloguePrice() {
    const api = await aShopper([boter, boterAtVomar]);
    const listingId = await firstHit(api, 'botergoud');
    await api.post('/api/list/items', { listingId });
    return { api, listingId };
  }

  /**
   * A later day's import, in which Vomar's catalogue still moves (another of its prices changed), so
   * the Botergoud price counts as seen again. An unchanged Vomar part would be a frozen Store (#48).
   */
  let day = 0;
  async function importNextDay(api: Api) {
    day += 1;
    api.baseline.listings = [boter, boterAtVomar, aListing({ store: 'vomar', name: 'Vomar brood', priceCents: 100 + day })];
    await api.post('/api/catalogue/import');
  }

  it('accepts a hand-entered price for a Product Vomar already sells, and never changes the fetched price', async () => {
    const { api, listingId } = await withCataloguePrice();
    const before = await vomarOption(api);
    expect(before.prices.handEntered).toBeNull();

    const res = await api.post('/api/hand-entered-prices', { listingId, store: 'vomar', priceCents: 319 });

    expect(res.status).toBe(201);
    const option = await vomarOption(api);
    expect(option.prices.fetched).toEqual(before.prices.fetched);
    expect(option.prices.fetched).toMatchObject({ priceCents: 349, stale: false });
    expect(option.prices.handEntered).toEqual({ priceCents: 319, at: '2026-12-08T09:00:00.000Z', stale: false });
  });

  it('compares with the freshest of the two: the one entered after the import, until the next import', async () => {
    const { api, listingId } = await withCataloguePrice();
    api.clock.advanceDays(1);
    await api.post('/api/hand-entered-prices', { listingId, store: 'vomar', priceCents: 319 });

    expect(await vomarOption(api)).toMatchObject({ priceCents: 319, handEntered: true, stale: false });

    api.clock.advanceDays(1);
    await importNextDay(api);
    expect(await vomarOption(api)).toMatchObject({ priceCents: 349, handEntered: false, stale: false });
  });

  it('flags a hand-entered price as stale at 15 days but not at 13, and then compares the fetched price', async () => {
    const { api, listingId } = await withCataloguePrice();
    await api.post('/api/hand-entered-prices', { listingId, store: 'vomar', priceCents: 319 });

    api.clock.advanceDays(13);
    await importNextDay(api);
    expect((await vomarOption(api)).prices.handEntered).toMatchObject({ stale: false });
    api.clock.advanceDays(2);
    await importNextDay(api);
    const option = await vomarOption(api);
    expect(option.prices.handEntered).toMatchObject({ priceCents: 319, stale: true });
    expect(option).toMatchObject({ priceCents: 349, handEntered: false, stale: false });
  });

  it('uses a fresh hand-entered price over a fetched price that is 15 days old, which is flagged stale', async () => {
    const { api, listingId } = await withCataloguePrice();
    api.clock.advanceDays(15);
    await api.post('/api/hand-entered-prices', { listingId, store: 'vomar', priceCents: 319 });

    const option = await vomarOption(api);
    expect(option.prices.fetched).toMatchObject({ priceCents: 349, stale: true });
    expect(option).toMatchObject({ priceCents: 319, handEntered: true, stale: false });
  });

  it('still compares when both are stale, with the freshest, and flags it', async () => {
    const { api, listingId } = await withCataloguePrice();
    api.clock.advanceDays(1);
    await api.post('/api/hand-entered-prices', { listingId, store: 'vomar', priceCents: 319 });
    api.clock.advanceDays(15);

    const option = await vomarOption(api);
    expect(option.prices.fetched).toMatchObject({ stale: true });
    expect(option.prices.handEntered).toMatchObject({ stale: true });
    expect(option).toMatchObject({ priceCents: 319, handEntered: true, stale: true });
  });

  it('picks the hand-entered price up when a real Listing appears later, with no second Product', async () => {
    const api = await aShopper();
    const listingId = await firstHit(api, 'botergoud');
    await api.post('/api/list/items', { listingId });
    await api.post('/api/hand-entered-prices', { listingId, store: 'vomar', priceCents: 319 });
    const handOnly = await vomarOption(api);
    expect(handOnly).toMatchObject({ priceCents: 319, handEntered: true });
    expect(handOnly.prices.fetched).toBeNull();

    api.clock.advanceDays(1);
    api.baseline.listings = [boter, boterAtVomar];
    await api.post('/api/catalogue/import');

    const options = await vomarOptions(api);
    expect(options).toHaveLength(1);
    expect(options[0]!.prices.fetched).toMatchObject({ priceCents: 349 });
    expect(options[0]!.prices.handEntered).toMatchObject({ priceCents: 319 });
    const search = await api.get('/api/search?q=botergoud');
    expect(search.body.results.filter((r: { store: { code: string } }) => r.store.code === 'vomar')).toHaveLength(1);
  });
});

describe('Hand-entered prices in Validation', () => {
  const boterAtAh = aListing({ store: 'ah', name: 'Campina Botergoud gezouten', priceCents: 329, sizeText: '250 g' });

  /** The shopper puts Botergoud on the List and types in Vomar's price for it. */
  async function withVomarPrice(priceCents: number, listings: SourceListing[] = [boter]) {
    const api = await aShopper(listings);
    const listingId = await firstHit(api, 'botergoud');
    await api.post('/api/list/items', { listingId, quantity: 2 });
    await api.post('/api/hand-entered-prices', { listingId, store: 'vomar', priceCents });
    return api;
  }

  it('assigns the Item to Vomar when the hand-entered price is the cheapest', async () => {
    const api = await withVomarPrice(319);

    const res = await api.post('/api/trips');

    const [item] = res.body.items;
    expect(item.best).toMatchObject({
      store: { code: 'vomar', name: 'Vomar' },
      priceCents: 319,
      effectivePriceCents: 638,
      unitPrice: { cents: 1276, per: 'kg' },
      handEntered: true,
      stale: false,
    });
    expect(item.options.map((o: { store: { code: string } }) => o.store.code)).toEqual(['vomar', 'dirk']);
  });

  it('ranks a dearer hand-entered price behind the catalogue prices', async () => {
    const api = await withVomarPrice(399, [boter, boterAtAh]);

    const res = await api.post('/api/trips');

    const [item] = res.body.items;
    expect(item.best).toMatchObject({ store: { code: 'ah' }, handEntered: false, stale: false });
    expect(item.options.map((o: { store: { code: string }; effectivePriceCents: number }) => [o.store.code, o.effectivePriceCents])).toEqual([
      ['ah', 658],
      ['dirk', 710],
      ['vomar', 798],
    ]);
  });

  it('keeps using the hand-entered price after the next catalogue import', async () => {
    const api = await withVomarPrice(319);

    api.clock.advanceDays(1);
    await api.post('/api/catalogue/import');
    const res = await api.post('/api/trips');

    expect(res.body.items[0].best).toMatchObject({ store: { code: 'vomar' }, priceCents: 319 });
  });

  it('puts the Item on the Vomar Store list when the Trip is confirmed', async () => {
    const api = await withVomarPrice(319);
    const trip = await api.post('/api/trips');

    const confirmed = await api.post(`/api/trips/${trip.body.id}/confirm`);

    expect(confirmed.body.storeLists).toEqual([
      expect.objectContaining({ store: { code: 'vomar', name: 'Vomar' }, totalCents: 638 }),
    ]);
  });
});

describe('Staleness of hand-entered prices', () => {
  async function enteredDaysAgo(days: number) {
    const api = await aShopper();
    const listingId = await firstHit(api, 'botergoud');
    await api.post('/api/list/items', { listingId });
    await api.post('/api/hand-entered-prices', { listingId, store: 'vomar', priceCents: 319 });
    api.clock.advanceDays(days);
    return { api, listingId };
  }

  it('is fresh 13 days after entry', async () => {
    const { api } = await enteredDaysAgo(13);

    expect((await api.get('/api/hand-entered-prices')).body.prices).toEqual([expect.objectContaining({ stale: false })]);
    expect((await api.post('/api/trips')).body.items[0].best).toMatchObject({ store: { code: 'vomar' }, stale: false });
  });

  it('is flagged stale 15 days after entry, and still used in Validation', async () => {
    const { api } = await enteredDaysAgo(15);

    expect((await api.get('/api/hand-entered-prices')).body.prices).toEqual([expect.objectContaining({ stale: true })]);
    const trip = await api.post('/api/trips');
    expect(trip.body.items[0].best).toMatchObject({ store: { code: 'vomar' }, priceCents: 319, stale: true });
    expect((await api.get(`/api/trips/${trip.body.id}`)).body.items[0].best).toMatchObject({ stale: true });
    const confirmed = await api.post(`/api/trips/${trip.body.id}/confirm`);
    expect(confirmed.body.storeLists[0].items[0].option).toMatchObject({ stale: true });
  });

  it('is fresh again once the price is entered again', async () => {
    const { api, listingId } = await enteredDaysAgo(15);

    await api.post('/api/hand-entered-prices', { listingId, store: 'vomar', priceCents: 329 });

    expect((await api.get('/api/hand-entered-prices')).body.prices).toEqual([
      expect.objectContaining({ priceCents: 329, stale: false }),
    ]);
  });
});
