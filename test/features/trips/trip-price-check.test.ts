import { describe, expect, it } from 'vitest';
import { aListing, anOffer, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// The Trip's Price check ("Check prices" on the Trip page): the shopper validated today but shops tomorrow.

const boterAh = aListing({ store: 'ah', storeListingId: 'wi1', name: 'Campina Botergoud ongezouten', priceCents: 465, sizeText: '250 g' });
const boterDirk = aListing({ store: 'dirk', storeListingId: '18278', name: 'Campina Botergoud ongezouten', priceCents: 455, sizeText: '250 g' });
const melkAh = aListing({ store: 'ah', storeListingId: 'wi2', name: 'Arla Halfvolle melk', priceCents: 149, sizeText: '1 l' });

type Api = ReturnType<typeof createTestApp>;

async function aShopper(ah: FakeConnector, dirk: FakeConnector): Promise<Api> {
  const api = createTestApp({ listings: [boterAh, boterDirk, melkAh], connectors: [ah, dirk] });
  await api.post('/api/catalogue/import');
  await api.patch('/api/settings', { storeCap: 2, moveThresholdCents: 0 });
  return api;
}

async function addToList(api: Api, query: string): Promise<number> {
  const [found] = (await api.get(`/api/search?q=${encodeURIComponent(query)}`)).body.results;
  return (await api.post('/api/list/items', { listingId: found.id })).body.id;
}

describe("Check prices on an open Trip", () => {
  it('re-plans unticked Items on the prices of the day the shopper checks them', async () => {
    const ah = new FakeConnector('ah', [boterAh, melkAh]);
    const dirk = new FakeConnector('dirk', [boterDirk]);
    const api = await aShopper(ah, dirk);
    await addToList(api, 'botergoud');
    await addToList(api, 'halfvolle melk');
    const draft = await api.post('/api/trips');
    const confirmed = await api.post(`/api/trips/${draft.body.id}/confirm`);
    const boterStore = (trip: { storeLists: Array<{ store: { code: string }; items: Array<{ name: string }> }> }) =>
      trip.storeLists.find((list) => list.items.some((item) => item.name.includes('Botergoud')))?.store.code;
    expect(boterStore(confirmed.body)).toBe('dirk');

    // Next day AH puts the boter on Offer.
    api.clock.advanceDays(1);
    ah.offers = [anOffer(boterAh, { mechanism: { kind: 'straight_price', priceCents: 299 } })];

    const checked = await api.post(`/api/trips/${draft.body.id}/price-check`);

    expect(checked.status).toBe(200);
    expect(checked.body.status).toBe('confirmed');
    expect(boterStore(checked.body)).toBe('ah');
    expect(checked.body.totalCents).toBe(299 + 149);
  });

  it('keeps a ticked Item as it was ticked', async () => {
    const ah = new FakeConnector('ah', [boterAh, melkAh]);
    const dirk = new FakeConnector('dirk', [boterDirk]);
    const api = await aShopper(ah, dirk);
    const boterId = await addToList(api, 'botergoud');
    const draft = await api.post('/api/trips');
    await api.post(`/api/trips/${draft.body.id}/confirm`);
    await api.patch(`/api/trips/${draft.body.id}/items/${boterId}`, { ticked: true });
    ah.offers = [anOffer(boterAh, { mechanism: { kind: 'straight_price', priceCents: 299 } })];

    const checked = await api.post(`/api/trips/${draft.body.id}/price-check`);

    const items = checked.body.storeLists.flatMap((l: { items: unknown[] }) => l.items);
    expect(items).toEqual([expect.objectContaining({ itemId: boterId, ticked: true, option: expect.objectContaining({ store: expect.objectContaining({ code: 'dirk' }) }) })]);
  });

  it('checks the prices of a draft Trip too', async () => {
    const ah = new FakeConnector('ah', [boterAh, melkAh]);
    const dirk = new FakeConnector('dirk', [boterDirk]);
    const api = await aShopper(ah, dirk);
    await addToList(api, 'botergoud');
    const draft = await api.post('/api/trips');
    dirk.listings = [{ ...boterDirk, priceCents: 399 }];

    const checked = await api.post(`/api/trips/${draft.body.id}/price-check`);

    expect(checked.body.status).toBe('draft');
    expect(checked.body.items[0].best).toMatchObject({ store: { code: 'dirk' }, priceCents: 399 });
  });

  it("says when the prices were checked, by the app's clock", async () => {
    const api = await aShopper(new FakeConnector('ah', [boterAh]), new FakeConnector('dirk', [boterDirk]));
    await addToList(api, 'botergoud');
    const draft = await api.post('/api/trips');
    api.clock.set(new Date('2026-12-09T14:02:00Z'));

    const checked = await api.post(`/api/trips/${draft.body.id}/price-check`);

    expect(checked.body.checkedAt).toBe('2026-12-09T14:02:00.000Z');
  });

  it('keeps what a Store answered in time and says how many prices it could not check', async () => {
    const ah = new FakeConnector('ah', [boterAh, melkAh]).inBatchesOf(1);
    const dirk = new FakeConnector('dirk', [boterDirk]);
    const api = await aShopper(ah, dirk);
    await addToList(api, 'botergoud');
    await addToList(api, 'halfvolle melk');
    const draft = await api.post('/api/trips');
    await api.post(`/api/trips/${draft.body.id}/confirm`);
    // The next day AH answers for the boter, now cheaper than at Dirk, then runs out of time.
    api.clock.advanceDays(1);
    ah.listings = [{ ...boterAh, priceCents: 399 }, { ...melkAh, priceCents: 139 }];
    ah.requestedRefs.splice(0);
    ah.stallingAfter(1, api.clock);

    const checked = await api.post(`/api/trips/${draft.body.id}/price-check`);

    expect(checked.status).toBe(200);
    expect(checked.body.stores).toEqual([
      { store: { code: 'ah', name: 'AH' }, checked: 1, unchecked: 1 },
      { store: { code: 'dirk', name: 'Dirk' }, checked: 1, unchecked: 0 },
    ]);
    const bought = Object.fromEntries(
      checked.body.storeLists.flatMap((list: any) => list.items.map((item: any) => [item.name, [list.store.code, item.option.priceCents]])),
    );
    expect(bought).toEqual({ 'Campina Botergoud ongezouten': ['ah', 399], 'Arla Halfvolle melk': ['ah', 149] });
    expect(checked.body.brokenConnectors).toEqual([]);
  });

  it('refuses to check the prices of a closed Trip', async () => {
    const api = await aShopper(new FakeConnector('ah', [boterAh]), new FakeConnector('dirk', [boterDirk]));
    await addToList(api, 'botergoud');
    const draft = await api.post('/api/trips');
    await api.post(`/api/trips/${draft.body.id}/confirm`);
    await api.post(`/api/trips/${draft.body.id}/close`);

    expect((await api.post(`/api/trips/${draft.body.id}/price-check`)).status).toBe(409);
  });
});

describe('Validating on a confirmed Trip', () => {
  it('leaves the assignments of the existing unticked Items alone, even when prices have moved', async () => {
    const ah = new FakeConnector('ah', [boterAh, melkAh]);
    const dirk = new FakeConnector('dirk', [boterDirk]);
    const api = await aShopper(ah, dirk);
    await addToList(api, 'botergoud');
    const draft = await api.post('/api/trips');
    await api.post(`/api/trips/${draft.body.id}/confirm`);

    // Next day AH puts the boter on Offer, so a fresh plan would now pick AH.
    api.clock.advanceDays(1);
    ah.offers = [anOffer(boterAh, { mechanism: { kind: 'straight_price', priceCents: 299 } })];
    await api.post('/api/offers/fetch');
    await addToList(api, 'halfvolle melk');
    const validated = await api.post('/api/trips');

    const placed = validated.body.storeLists.flatMap((l: { store: { code: string }; items: Array<{ name: string }> }) =>
      l.items.map((item) => ({ name: item.name, store: l.store.code })),
    );
    expect(placed).toContainEqual({ name: expect.stringContaining('Botergoud'), store: 'dirk' });
    expect(placed).toContainEqual({ name: expect.stringContaining('melk'), store: 'ah' });
  });
});
