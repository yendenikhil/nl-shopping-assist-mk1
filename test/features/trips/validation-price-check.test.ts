import { describe, expect, it } from 'vitest';
import type { Connector } from '../../../src/price-sources/price-source.ts';
import { aListing, anOffer, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp, type TestAppOptions } from '../../support/test-app.ts';

const ahBoter = aListing({ store: 'ah', storeListingId: 'wi1', name: 'Campina Roomboter gezouten', priceCents: 299, sizeText: '250 g' });
const dirkBoter = aListing({ store: 'dirk', storeListingId: '1341', name: 'Campina Roomboter gezouten', priceCents: 329, sizeText: '250 g' });
const melk = aListing({ store: 'ah', storeListingId: 'wi2', name: 'Arla Halfvolle melk', priceCents: 149, sizeText: '1 l' });
const hagelslag = aListing({ store: 'ah', storeListingId: 'wi3', name: 'Venco Hagelslag puur', priceCents: 219, sizeText: '400 g' });

type Api = ReturnType<typeof createTestApp>;

/** A fresh app with the catalogue imported on 8 December. */
async function aShopper(connectors: Connector[], options: TestAppOptions = {}): Promise<Api> {
  const api = createTestApp({ listings: [ahBoter, dirkBoter, melk, hagelslag], connectors, ...options });
  await api.post('/api/catalogue/import');
  return api;
}

async function listingId(api: Api, query: string): Promise<number> {
  const [found] = (await api.get(`/api/search?q=${encodeURIComponent(query)}`)).body.results;
  return found.id;
}

async function addToList(api: Api, query: string): Promise<number> {
  return (await api.post('/api/list/items', { listingId: await listingId(api, query) })).body.id;
}

describe('The Price check on Validation', () => {
  it("asks the Connectors only about the List's Items, and plans on the fetched prices and Offers", async () => {
    const ah = new FakeConnector(
      'ah',
      [{ ...ahBoter, priceCents: 279 }, melk, hagelslag],
      [anOffer(ahBoter, { mechanism: { kind: 'straight_price', priceCents: 199 } })],
    );
    const api = await aShopper([ah]);
    await addToList(api, 'roomboter');

    const res = await api.post('/api/trips');

    expect(ah.requestedRefs).toEqual([[{ store: 'ah', storeListingId: 'wi1' }]]);
    expect(res.body.items[0].best).toMatchObject({ priceCents: 279, effectivePriceCents: 199 });
  });

  it('refreshes the other Pack sizes of the good too, so an Upsize suggestion is priced live', async () => {
    const ahBoter500 = aListing({ store: 'ah', storeListingId: 'wi500', name: 'Campina Roomboter gezouten', priceCents: 600, sizeText: '500 g' });
    const ah = new FakeConnector(
      'ah',
      [ahBoter, ahBoter500],
      [anOffer(ahBoter500, { mechanism: { kind: 'straight_price', priceCents: 450 } })],
    );
    const api = createTestApp({ listings: [ahBoter, ahBoter500], connectors: [ah] });
    await api.post('/api/catalogue/import');
    await addToList(api, 'roomboter');

    const res = await api.post('/api/trips');

    expect(ah.requestedRefs[0]).toEqual(
      expect.arrayContaining([{ store: 'ah', storeListingId: 'wi1' }, { store: 'ah', storeListingId: 'wi500' }]),
    );
    expect(res.body.items[0].suggestions).toEqual([
      expect.objectContaining({ kind: 'upsize', option: expect.objectContaining({ effectivePriceCents: 450 }) }),
    ]);
  });

  it("refreshes an Item's fallback Product too", async () => {
    const ah = new FakeConnector('ah', [ahBoter, melk, hagelslag]);
    const api = await aShopper([ah]);
    const itemId = await addToList(api, 'roomboter');
    await api.patch(`/api/list/items/${itemId}`, { fallbackListingId: await listingId(api, 'halfvolle') });

    await api.post('/api/trips');

    expect(ah.requestedRefs).toEqual([
      [
        { store: 'ah', storeListingId: 'wi1' },
        { store: 'ah', storeListingId: 'wi2' },
      ],
    ]);
  });
});

/** An AH Connector that answers every request with an error. */
function brokenAh(error = 'AH: HTTP 503'): FakeConnector {
  const ah = new FakeConnector('ah', [ahBoter, melk, hagelslag]);
  ah.failWith = new Error(error);
  return ah;
}

describe('A failing Connector', () => {
  it('falls back to the last known price, labelled with the date it is from', async () => {
    const api = await aShopper([brokenAh()]);
    await addToList(api, 'roomboter');
    api.clock.set('2026-12-10T09:00:00Z');

    const res = await api.post('/api/trips');

    expect(res.status).toBe(201);
    expect(res.body.items[0].best).toMatchObject({ priceCents: 299, priceFrom: '2026-12-08' });
    expect(res.body.items[0].options).toEqual([
      expect.objectContaining({ store: { code: 'ah', name: 'AH' }, priceFrom: '2026-12-08' }),
      // Dirk's price did not come from a broken Connector.
      expect.objectContaining({ store: { code: 'dirk', name: 'Dirk' }, priceFrom: null }),
    ]);
  });

  it('shows a "Connector broken" warning for its Store', async () => {
    const api = await aShopper([brokenAh()]);
    await addToList(api, 'roomboter');

    const res = await api.post('/api/trips');

    expect(res.body.brokenConnectors).toEqual([
      { store: { code: 'ah', name: 'AH' }, since: '2026-12-08T09:00:00.000Z', error: 'AH: HTTP 503' },
    ]);
    expect((await api.get('/api/connectors')).body).toEqual({ broken: res.body.brokenConnectors });
  });

  it('is no longer broken after the next successful refresh', async () => {
    const ah = brokenAh();
    const api = await aShopper([ah]);
    await addToList(api, 'roomboter');
    const draft = await api.post('/api/trips');

    ah.failWith = undefined;
    const res = await api.post(`/api/trips/${draft.body.id}/price-check`);

    expect(res.body.brokenConnectors).toEqual([]);
    expect(res.body.items[0].best.priceFrom).toBeNull();
  });

  it('remembers since when it is broken, with the latest error', async () => {
    const ah = brokenAh();
    const api = await aShopper([ah]);
    await addToList(api, 'roomboter');
    const draft = await api.post('/api/trips');

    api.clock.set('2026-12-09T09:00:00Z');
    ah.failWith = new Error('AH: HTTP 500');
    const res = await api.post(`/api/trips/${draft.body.id}/price-check`);

    expect(res.body.brokenConnectors).toEqual([
      expect.objectContaining({ since: '2026-12-08T09:00:00.000Z', error: 'AH: HTTP 500' }),
    ]);
  });

  it("doesn't stop the other Connectors refreshing", async () => {
    const dirk = new FakeConnector('dirk', [{ ...dirkBoter, priceCents: 249 }]);
    const api = await aShopper([brokenAh(), dirk]);
    await addToList(api, 'roomboter');

    const res = await api.post('/api/trips');

    expect(res.body.items[0].best).toMatchObject({ store: { code: 'dirk' }, priceCents: 249, priceFrom: null });
    expect(res.body.brokenConnectors.map((b: { store: { code: string } }) => b.store.code)).toEqual(['ah']);
  });

  it('keeps the date label on the Store list once the Trip is confirmed, even after recovering', async () => {
    const ah = brokenAh();
    const api = await aShopper([ah]);
    await addToList(api, 'roomboter');
    api.clock.set('2026-12-10T09:00:00Z');
    const draft = await api.post('/api/trips');
    await api.post(`/api/trips/${draft.body.id}/confirm`);

    ah.failWith = undefined;
    await api.post('/api/offers/fetch');
    const confirmed = await api.get(`/api/trips/${draft.body.id}`);

    expect(confirmed.body.storeLists[0].items[0].option).toMatchObject({ priceCents: 299, priceFrom: '2026-12-08' });
    expect(confirmed.body.brokenConnectors).toEqual([]);
  });

  it('is also marked broken by a failing daily Offer fetch', async () => {
    const api = await aShopper([brokenAh()]);
    await addToList(api, 'roomboter');

    await api.post('/api/offers/fetch');

    expect((await api.get('/api/connectors')).body.broken).toEqual([
      expect.objectContaining({ store: { code: 'ah', name: 'AH' }, error: 'AH: HTTP 503' }),
    ]);
  });

  it('stays broken while there is nothing at its Store to ask about', async () => {
    const ah = brokenAh();
    const dirkKwark = aListing({ store: 'dirk', storeListingId: '99', name: 'Melkan Kwark', priceCents: 99 });
    const api = await aShopper([ah], { listings: [ahBoter, dirkKwark] });
    const boterItem = await addToList(api, 'roomboter');
    await api.post('/api/trips');

    ah.failWith = undefined;
    await api.delete(`/api/list/items/${boterItem}`);
    await addToList(api, 'kwark');
    const res = await api.post('/api/trips');

    expect(res.body.brokenConnectors).toHaveLength(1);
  });
});

/** An AH that accepts the request and never answers. */
class HangingAh extends FakeConnector {
  constructor() {
    super('ah');
  }

  override fetchListings(): Promise<never> {
    return new Promise(() => {});
  }
}

describe('A Connector that hangs', () => {
  it('is given up on, so Validation still completes on the last known price', async () => {
    const dirk = new FakeConnector('dirk', [{ ...dirkBoter, priceCents: 319 }]);
    const api = await aShopper([new HangingAh(), dirk], { priceCheckTimeoutMs: 20 });
    await addToList(api, 'roomboter');

    const res = await api.post('/api/trips');

    expect(res.status).toBe(201);
    expect(res.body.items[0].best).toMatchObject({ store: { code: 'ah' }, priceCents: 299, priceFrom: '2026-12-08' });
    expect(res.body.items[0].options[1]).toMatchObject({ priceCents: 319, priceFrom: null });
    expect(res.body.brokenConnectors).toEqual([
      expect.objectContaining({ store: { code: 'ah', name: 'AH' }, error: 'No answer within 0.02 s' }),
    ]);
  });
});
