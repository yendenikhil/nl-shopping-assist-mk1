import { describe, expect, it } from 'vitest';
import { StoreBlockedError, StoreNetworkError } from '../../../src/price-sources/price-source.ts';
import { aListing, anOffer, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const blueBand = aListing({ store: 'ah', storeListingId: 'wi3834', name: 'Blue Band Voor koken, bakken en braden', priceCents: 199, sizeText: '250 g' });
const witlof = aListing({ store: 'ah', storeListingId: 'wi238834', name: 'AH Witlof', priceCents: 229, sizeText: '4 stuks' });
const oreo = aListing({ store: 'ah', storeListingId: 'wi142577', name: 'Oreo Covered Wit', priceCents: 299, sizeText: '6 x 2 stuks' });
const botergoud = aListing({ store: 'dirk', storeListingId: '1341', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' });

const oneplusone = anOffer(blueBand, { mechanism: { kind: 'n_plus_m_free', buy: 1, free: 1 }, description: '1+1 gratis' });
const witlofVoor = anOffer(witlof, { mechanism: { kind: 'straight_price', priceCents: 149 }, description: 'voor 1.49' });

type Api = ReturnType<typeof createTestApp>;

async function aShopper(ah: FakeConnector, now = '2026-12-09T07:30:00Z'): Promise<Api> {
  const api = createTestApp({ now, listings: [blueBand, witlof, oreo, botergoud], connectors: [ah] });
  await api.refreshCatalogue();
  return api;
}

async function addToList(api: Api, query: string): Promise<number> {
  const [found] = (await api.get(`/api/search?q=${encodeURIComponent(query)}`)).body.results;
  await api.post('/api/list/items', { listingId: found.id });
  return found.id;
}

describe('Daily Offer fetch', () => {
  it('also asks about other Pack sizes of the good, so an Upsize option has its Offer', async () => {
    const ahBoter = aListing({ store: 'ah', storeListingId: 'wi1', name: 'Campina Roomboter gezouten', priceCents: 299, sizeText: '250 g' });
    const ahBoter500 = aListing({ store: 'ah', storeListingId: 'wi500', name: 'Campina Roomboter gezouten', priceCents: 600, sizeText: '500 g' });
    const ah = new FakeConnector('ah', [ahBoter, ahBoter500], [anOffer(ahBoter500, { mechanism: { kind: 'straight_price', priceCents: 450 } })]);
    const api = createTestApp({ now: '2026-12-09T07:30:00Z', listings: [ahBoter, ahBoter500], connectors: [ah] });
    await api.refreshCatalogue();
    await addToList(api, 'roomboter');

    await api.fetchOffers();

    expect(ah.requestedRefs[0]).toEqual(
      expect.arrayContaining([{ store: 'ah', storeListingId: 'wi1' }, { store: 'ah', storeListingId: 'wi500' }]),
    );
    expect((await api.get('/api/offers')).body.offers).toEqual([expect.objectContaining({ priceCents: 600 })]);
  });

  it("stores the running Offers of the household's Listings, normalised, with validity and loyalty card", async () => {
    const api = await aShopper(new FakeConnector('ah', [blueBand, witlof], [oneplusone, witlofVoor]));
    const blueBandId = await addToList(api, 'blue band');
    const witlofId = await addToList(api, 'witlof');

    const fetched = await api.fetchOffers();

    expect(fetched.status).toBe(200);
    expect(fetched.body.connectors).toEqual([{ store: 'ah', ok: true, listings: 2, offers: 2 }]);
    const running = await api.get('/api/offers');
    expect(running.body.offers).toEqual([
      {
        listingId: blueBandId,
        store: { code: 'ah', name: 'AH' },
        name: 'Blue Band Voor koken, bakken en braden',
        priceCents: 199,
        description: '1+1 gratis',
        mechanism: { kind: 'n_plus_m_free', buy: 1, free: 1 },
        validFrom: '2026-12-07',
        validUntil: '2026-12-13',
        loyaltyCard: 'bonuskaart',
      },
      expect.objectContaining({ listingId: witlofId, description: 'voor 1.49', mechanism: { kind: 'straight_price', priceCents: 149 } }),
    ]);
  });

  it("asks each Connector only about the household's Listings at its Store, Items taken off the List included", async () => {
    const ah = new FakeConnector('ah', [blueBand, witlof, oreo]);
    const api = await aShopper(ah);
    await addToList(api, 'blue band');
    await addToList(api, 'botergoud');
    const oreoId = await addToList(api, 'oreo');
    const items = (await api.get('/api/list')).body.items as Array<{ id: number; product: { listingId: number } }>;
    await api.delete(`/api/list/items/${items.find((i) => i.product?.listingId === oreoId)!.id}`);

    await api.fetchOffers();

    expect(ah.requestedRefs).toEqual([
      [
        { store: 'ah', storeListingId: 'wi3834' },
        { store: 'ah', storeListingId: 'wi142577' },
      ],
    ]);
  });

  it('asks nothing when the household has no Listings at that Store', async () => {
    const ah = new FakeConnector('ah', [blueBand]);
    const api = await aShopper(ah);
    await addToList(api, 'botergoud');

    const fetched = await api.fetchOffers();

    expect(ah.requestedRefs).toEqual([]);
    expect(fetched.body.connectors).toEqual([{ store: 'ah', ok: true, listings: 0, offers: 0 }]);
  });

  it('records every fetched price as Price history and updates the Listing', async () => {
    const ah = new FakeConnector('ah', [{ ...blueBand, priceCents: 209 }]);
    const api = await aShopper(ah);
    const id = await addToList(api, 'blue band');

    await api.fetchOffers();

    expect((await api.get(`/api/listings/${id}/price-history`)).body.points).toEqual([{ date: '2026-12-09', priceCents: 209 }]);
    expect((await api.get('/api/search?q=blue band')).body.results[0]).toMatchObject({ priceCents: 209 });

    api.clock.advanceDays(1);
    ah.listings = [{ ...blueBand, priceCents: 219 }];
    await api.fetchOffers();
    expect((await api.get(`/api/listings/${id}/price-history`)).body.points).toEqual([
      { date: '2026-12-09', priceCents: 209 },
      { date: '2026-12-10', priceCents: 219 },
    ]);
  });

  it('drops an Offer the Store no longer runs, and is safe to re-run', async () => {
    const ah = new FakeConnector('ah', [blueBand], [oneplusone]);
    const api = await aShopper(ah);
    await addToList(api, 'blue band');

    await api.fetchOffers();
    await api.fetchOffers();
    expect((await api.get('/api/offers')).body.offers).toHaveLength(1);

    ah.offers = [];
    await api.fetchOffers();
    expect((await api.get('/api/offers')).body.offers).toEqual([]);
  });

  it('lists only Offers running today by the injected clock', async () => {
    const nextWeek = anOffer(witlof, {
      mechanism: { kind: 'straight_price', priceCents: 129 },
      validFrom: '2026-12-14',
      validUntil: '2026-12-20',
    });
    const ah = new FakeConnector('ah', [blueBand, witlof], [oneplusone, nextWeek]);
    const api = await aShopper(ah);
    await addToList(api, 'blue band');
    await addToList(api, 'witlof');
    await api.fetchOffers();

    expect((await api.get('/api/offers')).body.offers.map((o: { name: string }) => o.name)).toEqual([
      'Blue Band Voor koken, bakken en braden',
    ]);
    api.clock.set('2026-12-14T08:00:00Z');
    expect((await api.get('/api/offers')).body.offers.map((o: { name: string }) => o.name)).toEqual(['AH Witlof']);
  });

  it('reports a failing Connector and keeps its last Offers and prices', async () => {
    const ah = new FakeConnector('ah', [blueBand], [oneplusone]);
    const api = await aShopper(ah);
    await addToList(api, 'blue band');
    await api.fetchOffers();

    ah.failWith = new Error('AH: HTTP 503');
    const fetched = await api.fetchOffers();

    expect(fetched.status).toBe(200);
    expect(fetched.body.connectors).toEqual([{ store: 'ah', ok: false, error: 'AH: HTTP 503', kind: 'other' }]);
    expect((await api.get('/api/offers')).body.offers).toHaveLength(1);
  });
});

describe('A failed Offer fetch', () => {
  async function twoStores(ah: FakeConnector, dirk: FakeConnector) {
    const api = createTestApp({ now: '2026-12-09T07:30:00Z', listings: [blueBand, botergoud], connectors: [ah, dirk] });
    await api.refreshCatalogue();
    await addToList(api, 'blue band');
    await addToList(api, 'botergoud');
    return api;
  }

  it('retries only the Store that failed, after a network failure', async () => {
    const ah = new FakeConnector('ah', [blueBand]);
    const dirk = new FakeConnector('dirk', [botergoud]);
    const api = await twoStores(ah, dirk);
    ah.failWith = new StoreNetworkError('AH: timed out');
    const dirkAsked = dirk.requestedRefs.length;
    await api.fetchOffers();
    expect(dirk.requestedRefs).toHaveLength(dirkAsked + 1);

    ah.failWith = undefined;
    const retried = await api.fetchOffers({ retry: true });

    expect(retried.body.connectors).toEqual([{ store: 'ah', ok: true, listings: 1, offers: 0 }]);
    expect(dirk.requestedRefs).toHaveLength(dirkAsked + 1);
  });

  it('is not retried after anything but a network failure', async () => {
    const ah = new FakeConnector('ah', [blueBand]);
    const dirk = new FakeConnector('dirk', [botergoud]);
    const api = await twoStores(ah, dirk);
    ah.failWith = new Error('AH: unexpected answer');
    await api.fetchOffers();
    ah.failWith = undefined;
    const asked = ah.requestedRefs.length;

    expect((await api.fetchOffers({ retry: true })).body.connectors).toEqual([]);
    expect(ah.requestedRefs).toHaveLength(asked);
  });

  it('tells the command whether a retry is worth it: only a network failure is', async () => {
    const ah = new FakeConnector('ah', [blueBand]);
    const dirk = new FakeConnector('dirk', [botergoud]);
    const api = await twoStores(ah, dirk);
    dirk.failWith = new StoreBlockedError('Dirk: HTTP 403');
    expect((await api.fetchOffers()).body.connectors[1]).toEqual({ store: 'dirk', ok: false, error: 'Dirk: HTTP 403', kind: 'blocked' });
  });
});
