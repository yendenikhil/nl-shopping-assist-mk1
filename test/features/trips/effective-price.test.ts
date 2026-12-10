import { describe, expect, it } from 'vitest';
import type { OfferMechanism, SourceListing } from '../../../src/price-sources/price-source.ts';
import { aListing, anOffer, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const blueBand = aListing({ store: 'ah', storeListingId: 'wi3834', name: 'Blue Band Voor koken, bakken en braden', priceCents: 199, sizeText: '250 g' });

type Api = ReturnType<typeof createTestApp>;

/**
 * A shopper with `quantity` × the Listing on the List, after the daily Offer fetch brought in the
 * Offer from the Store's Connector. Wednesday of the Bonus week 2026-12-07..13.
 */
async function withOffer(
  mechanism: OfferMechanism | null,
  quantity: number,
  listing: SourceListing = blueBand,
  description = 'Bonus',
  validity: { validFrom?: string; validUntil?: string } = {},
): Promise<Api> {
  const offers = mechanism ? [anOffer(listing, { mechanism, description, ...validity })] : [];
  const ah = new FakeConnector('ah', [listing], offers);
  const api = createTestApp({ now: '2026-12-09T09:00:00Z', listings: [listing], connectors: [ah] });
  await api.post('/api/catalogue/import');
  const [found] = (await api.get(`/api/search?q=${encodeURIComponent(listing.name)}`)).body.results;
  await api.post('/api/list/items', { listingId: found.id, quantity });
  await api.post('/api/offers/fetch');
  return api;
}

async function effectivePrice(api: Api): Promise<number> {
  const trip = await api.post('/api/trips');
  return trip.body.items[0].best.effectivePriceCents;
}

describe('Effective price with an Offer', () => {
  it('is quantity × shelf price without an Offer', async () => {
    expect(await effectivePrice(await withOffer(null, 3))).toBe(597);
  });

  it('uses the Offer price for every item of a straight discount', async () => {
    expect(await effectivePrice(await withOffer({ kind: 'straight_price', priceCents: 149 }, 2))).toBe(298);
  });

  describe('1+1 gratis', () => {
    const oneplusone: OfferMechanism = { kind: 'n_plus_m_free', buy: 1, free: 1 };
    it('charges one for two', async () => expect(await effectivePrice(await withOffer(oneplusone, 2))).toBe(199));
    it('charges full price for one (the free one is not taken)', async () =>
      expect(await effectivePrice(await withOffer(oneplusone, 1))).toBe(199));
    it('charges two for three', async () => expect(await effectivePrice(await withOffer(oneplusone, 3))).toBe(398));
  });

  describe('2+1 gratis', () => {
    const twoplusone: OfferMechanism = { kind: 'n_plus_m_free', buy: 2, free: 1 };
    it('charges two for three', async () => expect(await effectivePrice(await withOffer(twoplusone, 3))).toBe(398));
    it('charges three for four', async () => expect(await effectivePrice(await withOffer(twoplusone, 4))).toBe(597));
    it('charges four for six', async () => expect(await effectivePrice(await withOffer(twoplusone, 6))).toBe(796));
  });

  describe('2e halve prijs', () => {
    const halvePrijs: OfferMechanism = { kind: 'nth_item_percent_off', nth: 2, percentOff: 50 };
    const roomboter = aListing({ store: 'ah', storeListingId: 'wi127487', name: 'AH Roomboter ongezouten', priceCents: 229, sizeText: '250 g' });
    it('takes half off the second item, rounding the total to the nearest cent', async () =>
      expect(await effectivePrice(await withOffer(halvePrijs, 2, roomboter))).toBe(344)); // 2.29 + 1.145
    it('charges full price for one', async () => expect(await effectivePrice(await withOffer(halvePrijs, 1, roomboter))).toBe(229));
    it('takes half off every second item', async () =>
      expect(await effectivePrice(await withOffer(halvePrijs, 4, roomboter))).toBe(687)); // 4 × 2.29 − 2 × 1.145
  });

  describe('N voor €X', () => {
    const twoFor379: OfferMechanism = { kind: 'n_for_price', count: 2, priceCents: 379 };
    const philadelphia = aListing({ store: 'ah', storeListingId: 'wi384175', name: 'Philadelphia original', priceCents: 299, sizeText: '200 g' });
    it('charges the bundle price for N', async () => expect(await effectivePrice(await withOffer(twoFor379, 2, philadelphia))).toBe(379));
    it('charges shelf price for the items outside a bundle', async () =>
      expect(await effectivePrice(await withOffer(twoFor379, 3, philadelphia))).toBe(678));
    it('charges shelf price below N', async () => expect(await effectivePrice(await withOffer(twoFor379, 1, philadelphia))).toBe(299));
  });
});

describe('Validation shows the Offer', () => {
  it('next to the shelf price and the Effective price', async () => {
    const api = await withOffer({ kind: 'n_plus_m_free', buy: 1, free: 1 }, 2, blueBand, '1+1 gratis');

    const trip = await api.post('/api/trips');

    expect(trip.body.items[0].best).toMatchObject({
      priceCents: 199,
      effectivePriceCents: 199,
      offer: {
        description: '1+1 gratis',
        mechanism: { kind: 'n_plus_m_free', buy: 1, free: 1 },
        validFrom: '2026-12-07',
        validUntil: '2026-12-13',
        loyaltyCard: 'bonuskaart',
      },
    });
    expect(trip.body.totalCents).toBe(199);
  });

  describe('the Unit price', () => {
    const twoFor379: OfferMechanism = { kind: 'n_for_price', count: 2, priceCents: 379 };
    const philadelphia = aListing({ store: 'ah', storeListingId: 'wi384175', name: 'Philadelphia original', priceCents: 299, sizeText: '200 g' });

    it('is per kg at the Offer price when the quantity takes the Offer', async () => {
      const trip = await (await withOffer(twoFor379, 2, philadelphia, '2 voor 3.79')).post('/api/trips');
      expect(trip.body.items[0].best.unitPrice).toEqual({ cents: 948, per: 'kg' }); // 3.79 for 400 g
    });

    it('is per kg at the shelf price when the quantity is below the Offer', async () => {
      const trip = await (await withOffer(twoFor379, 1, philadelphia, '2 voor 3.79')).post('/api/trips');
      expect(trip.body.items[0].best.unitPrice).toEqual({ cents: 1495, per: 'kg' }); // 2.99 for 200 g
    });
  });

  it('shows no Offer when there is none', async () => {
    const trip = await (await withOffer(null, 1)).post('/api/trips');
    expect(trip.body.items[0].best.offer).toBeNull();
  });

  it('ignores an Offer once its last day has passed', async () => {
    const api = await withOffer({ kind: 'straight_price', priceCents: 149 }, 2, blueBand, 'voor 1.49');

    api.clock.set('2026-12-13T22:30:00Z'); // 23:30 on Sunday 13 December in Amsterdam: still on
    expect((await api.post('/api/trips')).body.items[0].best.effectivePriceCents).toBe(298);

    api.clock.set('2026-12-13T23:30:00Z'); // 00:30 on Monday 14 December in Amsterdam: over
    const trip = await api.get('/api/trips/latest'); // the open draft follows the Offers running now
    expect(trip.body.items[0].best).toMatchObject({ effectivePriceCents: 398, offer: null });
  });

  it('ignores an Offer that has not started yet', async () => {
    const nextWeek = { validFrom: '2026-12-14', validUntil: '2026-12-20' };
    const api = await withOffer({ kind: 'straight_price', priceCents: 149 }, 1, blueBand, 'voor 1.49', nextWeek);
    expect((await api.post('/api/trips')).body.items[0].best.offer).toBeNull();
  });

  it('keeps the Offer and Effective price on the Store list after the Offer has ended', async () => {
    const api = await withOffer({ kind: 'n_plus_m_free', buy: 1, free: 1 }, 2, blueBand, '1+1 gratis');
    const trip = await api.post('/api/trips');
    await api.post(`/api/trips/${trip.body.id}/confirm`);

    api.clock.set('2026-12-15T09:00:00Z');
    const confirmed = await api.get(`/api/trips/${trip.body.id}`);

    expect(confirmed.body.storeLists[0].items[0].option).toMatchObject({
      effectivePriceCents: 199,
      offer: expect.objectContaining({ description: '1+1 gratis' }),
    });
  });
});
