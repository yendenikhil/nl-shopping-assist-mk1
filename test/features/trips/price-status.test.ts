import { describe, expect, it } from 'vitest';
import type { OfferMechanism } from '../../../src/price-sources/price-source.ts';
import { aListing, anOffer, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const blueBand = (priceCents: number) =>
  aListing({ store: 'ah', storeListingId: 'wi3834', name: 'Blue Band Bakken en braden', priceCents, sizeText: '250 g' });

interface Scenario {
  /** Injected Price history: the shelf price imported on each earlier day, oldest first, ending yesterday. */
  earlier?: number[];
  /** The shelf price today, Wednesday 2026-12-09 of the Bonus week. */
  today: number;
  /** An Offer running today. */
  offer?: OfferMechanism;
  quantity?: number;
}

/** A shopper with the Item on the List, after `earlier.length` days of imports and today's fetches. */
async function shopper({ earlier = [], today, offer, quantity = 1 }: Scenario) {
  const ah = new FakeConnector('ah', [blueBand(today)], offer ? [anOffer(blueBand(today), { mechanism: offer })] : []);
  const api = createTestApp({ now: '2026-12-09T09:00:00Z', connectors: [ah] });
  const importOn = async (daysAgo: number, priceCents: number) => {
    api.clock.set('2026-12-09T09:00:00Z');
    api.clock.advanceDays(-daysAgo);
    api.baseline.listings = [blueBand(priceCents)];
    await api.post('/api/catalogue/import');
  };
  for (const [index, priceCents] of earlier.entries()) await importOn(earlier.length - index, priceCents);
  await importOn(0, today);
  const [found] = (await api.get('/api/search?q=blue+band')).body.results;
  await api.post('/api/list/items', { listingId: found.id, quantity });
  await api.post('/api/offers/fetch');
  return api;
}

async function bestOption(scenario: Scenario) {
  const api = await shopper(scenario);
  return (await api.post('/api/trips')).body.items[0].best;
}

describe('Validation marks a price normal or on Offer, judged against Price history', () => {
  it('is on Offer when an Offer takes the price below the usual price', async () => {
    const best = await bestOption({ earlier: [229, 229, 229], today: 229, offer: { kind: 'straight_price', priceCents: 179 } });

    expect(best).toMatchObject({ priceStatus: 'on_offer', usualPriceCents: 229, effectivePriceCents: 179 });
  });

  it('is normal at the usual price without an Offer', async () => {
    const best = await bestOption({ earlier: [229, 229, 229], today: 229 });

    expect(best).toMatchObject({ priceStatus: 'normal', usualPriceCents: 229 });
  });

  it('is normal when an Offer only brings a raised shelf price back to the usual price', async () => {
    const best = await bestOption({ earlier: [199, 199, 199], today: 249, offer: { kind: 'straight_price', priceCents: 199 } });

    expect(best).toMatchObject({ priceStatus: 'normal', usualPriceCents: 199 });
    expect(best.offer).not.toBeNull();
  });

  it('is on Offer when the price is well below usual although no Offer is known', async () => {
    const best = await bestOption({ earlier: [229, 229, 229], today: 179 });

    expect(best).toMatchObject({ priceStatus: 'on_offer', usualPriceCents: 229, offer: null });
  });

  it('needs the price to be at least 5% below usual', async () => {
    expect((await bestOption({ earlier: [200, 200, 200], today: 191 })).priceStatus).toBe('normal');
    expect((await bestOption({ earlier: [200, 200, 200], today: 190 })).priceStatus).toBe('on_offer');
  });

  it('judges a multi-buy Offer by what each item costs at the Item\'s quantity', async () => {
    const onePlusOne: OfferMechanism = { kind: 'n_plus_m_free', buy: 1, free: 1 };

    expect((await bestOption({ earlier: [199, 199], today: 199, offer: onePlusOne, quantity: 1 })).priceStatus).toBe('normal');
    expect((await bestOption({ earlier: [199, 199], today: 199, offer: onePlusOne, quantity: 2 })).priceStatus).toBe('on_offer');
  });

  it('is not moved by a few cheap days: the usual price is the middle of the history', async () => {
    const best = await bestOption({ earlier: [229, 229, 229, 149, 149], today: 149 });

    expect(best).toMatchObject({ priceStatus: 'on_offer', usualPriceCents: 229 });
  });

  it('looks back 8 weeks, so an old price stops counting', async () => {
    const eightWeeksAt = (priceCents: number) => Array<number>(56).fill(priceCents);
    const best = await bestOption({ earlier: [...eightWeeksAt(299), ...eightWeeksAt(229)], today: 229 });

    expect(best).toMatchObject({ priceStatus: 'normal', usualPriceCents: 229 });
  });

  it('compares with the shelf price while there is no earlier history', async () => {
    const withOffer = await bestOption({ today: 229, offer: { kind: 'straight_price', priceCents: 179 } });
    const without = await bestOption({ today: 229 });

    expect(withOffer).toMatchObject({ priceStatus: 'on_offer', usualPriceCents: 229 });
    expect(without).toMatchObject({ priceStatus: 'normal', usualPriceCents: 229 });
  });

  it('keeps the mark on the Store list as it was on the day of confirming', async () => {
    const api = await shopper({ earlier: [229, 229, 229], today: 179 });
    const trip = (await api.post('/api/trips')).body;
    await api.post(`/api/trips/${trip.id}/confirm`);

    for (let day = 0; day < 10; day++) {
      api.clock.advanceDays(1);
      await api.post('/api/catalogue/import'); // 1.79 is now the common price
    }
    const confirmed = await api.get(`/api/trips/${trip.id}`);

    expect(confirmed.body.storeLists[0].items[0].option).toMatchObject({ priceStatus: 'on_offer', usualPriceCents: 229 });
  });
});

describe('Every option in Validation is marked', () => {
  const peanutButter = (store: 'dirk' | 'jumbo', priceCents: number, grams = 350) =>
    aListing({ store, storeListingId: `${store}-${grams}`, name: 'Calvé Pindakaas', priceCents, sizeText: `${grams} g` });

  it('including the next best option and an Upsize suggestion', async () => {
    const api = createTestApp({
      now: '2026-12-08T09:00:00Z',
      listings: [peanutButter('dirk', 349), peanutButter('jumbo', 349), peanutButter('dirk', 435, 650)],
    });
    await api.post('/api/catalogue/import');
    api.clock.advanceDays(1);
    api.baseline.listings = [peanutButter('dirk', 299), peanutButter('jumbo', 349), peanutButter('dirk', 435, 650)];
    await api.post('/api/catalogue/import');
    const results = (await api.get('/api/search?q=pindakaas')).body.results;
    const small = results.find((l: { priceCents: number }) => l.priceCents === 299);
    await api.post('/api/list/items', { listingId: small.id });

    const [item] = (await api.post('/api/trips')).body.items;

    expect(item.options).toEqual([
      expect.objectContaining({ priceCents: 299, priceStatus: 'on_offer' }),
      expect.objectContaining({ priceCents: 349, priceStatus: 'normal' }),
    ]);
    expect(item.suggestions[0].option).toMatchObject({ priceCents: 435, priceStatus: 'normal' });
  });
});
