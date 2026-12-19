import { describe, expect, it } from 'vitest';
import type { OfferMechanism, SourceListing, SourceOffer } from '../../../src/price-sources/price-source.ts';
import { aListing, anOffer, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

const blueBand = aListing({ store: 'ah', storeListingId: 'wi3834', name: 'Blue Band Voor koken, bakken en braden', priceCents: 199, sizeText: '250 g' });

const onePlusOne: OfferMechanism = { kind: 'n_plus_m_free', buy: 1, free: 1 };

type Api = ReturnType<typeof createTestApp>;

/**
 * A shopper with `quantity` × the first Listing on the List, after the daily Offer fetch brought in
 * the AH Offers. Wednesday of the Bonus week 2026-12-07..13.
 */
async function aShopper(listings: SourceListing[], offers: SourceOffer[], quantity = 1) {
  const ah = new FakeConnector('ah', listings.filter((l) => l.store === 'ah'), offers);
  const api = createTestApp({ now: '2026-12-09T09:00:00Z', listings, connectors: [ah] });
  await api.post('/api/catalogue/import');
  const itemId = await add(api, listings[0]!, quantity);
  await api.post('/api/offers/fetch');
  return { api, itemId, ah };
}

async function add(api: Api, listing: SourceListing, quantity = 1): Promise<number> {
  const found = (await api.get(`/api/search?q=${encodeURIComponent(listing.name)}`)).body.results as Array<{
    id: number;
    store: { code: string };
    sizeText: string;
  }>;
  const { id } = found.find((r) => r.store.code === listing.store && r.sizeText === listing.sizeText)!;
  return (await api.post('/api/list/items', { listingId: id, quantity })).body.id as number;
}

/** The open draft Trip as it is planned now (a draft follows prices and Offers); Validation when none is open. */
async function validate(api: Api) {
  const open = await api.get('/api/trips/latest');
  if (open.status === 200 && open.body.status === 'draft') return open.body;
  return (await api.post('/api/trips')).body;
}

describe('Multi-buy Offer suggestion', () => {
  it('proposes taking two on a 1+1 gratis when one is needed', async () => {
    const { api, itemId } = await aShopper([blueBand], [anOffer(blueBand, { mechanism: onePlusOne, description: '1+1 gratis' })]);

    const trip = await validate(api);

    expect(trip.items[0]).toMatchObject({ itemId, quantity: 1, best: { effectivePriceCents: 199 } });
    expect(trip.items[0].suggestions).toEqual([
      expect.objectContaining({
        kind: 'multibuy',
        quantity: 2,
        option: expect.objectContaining({
          store: { code: 'ah', name: 'AH' },
          effectivePriceCents: 199,
          offer: expect.objectContaining({ description: '1+1 gratis' }),
        }),
        // Two at today's price would be €3.98.
        savingsCents: 199,
      }),
    ]);
  });

  it('marks the suggestion on Offer, judged at the quantity it would buy', async () => {
    // One at 1+1 costs the usual €1.99; two for €1.99 is half the usual price each.
    const { api } = await aShopper([blueBand], [anOffer(blueBand, { mechanism: onePlusOne })]);

    const [item] = (await validate(api)).items;

    expect(item.best).toMatchObject({ priceStatus: 'normal' });
    expect(item.suggestions[0].option).toMatchObject({ priceStatus: 'on_offer', usualPriceCents: 199 });
  });
});

describe('Which multi-buy Offers are suggested', () => {
  async function suggestions(mechanism: OfferMechanism, quantity = 1, listing = blueBand) {
    const { api } = await aShopper([listing], [anOffer(listing, { mechanism })], quantity);
    return (await validate(api)).items[0].suggestions;
  }

  it('suggests the second item at half price', async () => {
    // Two for €2.99 instead of €3.98: 25% less each.
    expect(await suggestions({ kind: 'nth_item_percent_off', nth: 2, percentOff: 50 })).toMatchObject([
      { quantity: 2, option: { effectivePriceCents: 299 }, savingsCents: 99 },
    ]);
  });

  it('suggests completing an "N for €X" bundle', async () => {
    expect(await suggestions({ kind: 'n_for_price', count: 3, priceCents: 400 }, 2)).toMatchObject([
      { quantity: 3, option: { effectivePriceCents: 400 }, savingsCents: 197 },
    ]);
  });

  it('suggests the next free item beyond the ones already earned', async () => {
    // Three cost €3.98; a fourth is free.
    expect(await suggestions(onePlusOne, 3)).toMatchObject([{ quantity: 4, option: { effectivePriceCents: 398 } }]);
  });

  it('says nothing when the quantity already gets the Offer', async () => {
    expect(await suggestions(onePlusOne, 2)).toEqual([]);
  });

  it('says nothing about a straight discount, which needs no extra', async () => {
    expect(await suggestions({ kind: 'straight_price', priceCents: 99 })).toEqual([]);
  });

  it('does not suggest an Offer less than 15% cheaper per item', async () => {
    // Two for €17.60 instead of €20.00 saves €2.40, but is only 12% less each.
    const coffee = aListing({ store: 'ah', storeListingId: 'wi1', name: 'Douwe Egberts Aroma Rood', priceCents: 1000, sizeText: '500 g' });
    expect(await suggestions({ kind: 'n_for_price', count: 2, priceCents: 1760 }, 1, coffee)).toEqual([]);
  });

  it('does not suggest an Offer that saves less than €0.50', async () => {
    const yeast = aListing({ store: 'ah', storeListingId: 'wi2', name: 'Dr. Oetker Gist', priceCents: 49, sizeText: '21 g' });
    expect(await suggestions(onePlusOne, 1, yeast)).toEqual([]);
  });

  it('ignores an Offer that is no longer running', async () => {
    const { api } = await aShopper([blueBand], [anOffer(blueBand, { mechanism: onePlusOne })]);
    api.clock.set('2026-12-14T09:00:00Z');
    expect((await validate(api)).items[0].suggestions).toEqual([]);
  });

  it('suggests it for a Store brand item too', async () => {
    const ahBoter = aListing({ store: 'ah', storeListingId: 'wi127487', name: 'AH Roomboter ongezouten', priceCents: 229, sizeText: '250 g' });
    expect(await suggestions(onePlusOne, 1, ahBoter)).toMatchObject([{ kind: 'multibuy', quantity: 2 }]);
  });
});

describe('A multi-buy Offer at another Store', () => {
  const botergoud = (store: SourceListing['store'], priceCents: number) =>
    aListing({ store, storeListingId: `${store}-boter`, name: 'Campina Botergoud gezouten', priceCents, sizeText: '250 g' });
  const dirk = botergoud('dirk', 300);
  const ah = botergoud('ah', 350);
  const offer = anOffer(ah, { mechanism: onePlusOne });

  it('is suggested, and accepting moves the Item there', async () => {
    const { api, itemId } = await aShopper([dirk, ah], [offer]);
    const trip = await validate(api);
    expect(trip.items[0].best.store.code).toBe('dirk');
    const [suggestion] = trip.items[0].suggestions;
    // Two at Dirk's price are €6.00.
    expect(suggestion).toMatchObject({ quantity: 2, option: { store: { code: 'ah' }, effectivePriceCents: 350 }, savingsCents: 250 });

    const res = await api.post(`/api/trips/${trip.id}/items/${itemId}/suggestions/${suggestion.id}/accept`);
    expect(res.body.items[0]).toMatchObject({ quantity: 2, best: { store: { code: 'ah' }, effectivePriceCents: 350 } });
  });

  it('is not suggested when that Store is excluded for the Trip', async () => {
    const { api } = await aShopper([dirk, ah], [offer]);
    const trip = await validate(api);
    const res = await api.post(`/api/trips/${trip.id}/excluded-stores`, { store: 'ah' });
    expect(res.body.items[0].suggestions).toEqual([]);
  });

  it('is not suggested when the Store cap would keep the Item away from it', async () => {
    const dirkOnly = aListing({ store: 'dirk', storeListingId: 'dirk-pindakaas', name: 'Calve Pindakaas', priceCents: 250, sizeText: '350 g' });
    const { api } = await aShopper([dirk, ah, dirkOnly], [offer]);
    await add(api, dirkOnly);
    await api.patch('/api/settings', { storeCap: 1 });

    const trip = await validate(api);

    expect(trip.items[0].best.store.code).toBe('dirk');
    expect(trip.items[0].suggestions).toEqual([]);
  });
});

describe('Upsize suggestion with Offers', () => {
  it('prices the larger pack with its running Offer', async () => {
    const small = aListing({ store: 'ah', storeListingId: 'boter-250', name: 'Campina Botergoud gezouten', priceCents: 355, sizeText: '250 g' });
    const large = aListing({ store: 'ah', storeListingId: 'boter-500', name: 'Campina Botergoud gezouten', priceCents: 700, sizeText: '500 g' });
    const { api, itemId } = await aShopper([small, large], [anOffer(large, { mechanism: { kind: 'straight_price', priceCents: 500 } })]);
    // The daily Offer fetch covers Products the household has listed: list the large pack once.
    await api.delete(`/api/list/items/${await add(api, large)}`);
    await api.post('/api/offers/fetch');

    const trip = await validate(api);

    const [suggestion] = trip.items[0].suggestions;
    expect(suggestion).toMatchObject({
      kind: 'upsize',
      quantity: 1,
      option: { priceCents: 700, effectivePriceCents: 500, offer: { description: 'Bonus' } },
      savingsCents: 210,
    });
    const res = await api.post(`/api/trips/${trip.id}/items/${itemId}/suggestions/${suggestion.id}/accept`);
    expect(res.body.items[0].best.effectivePriceCents).toBe(500);
  });
});

describe('Deciding on a multi-buy Offer suggestion', () => {
  const offer = anOffer(blueBand, { mechanism: onePlusOne, description: '1+1 gratis' });

  it('raises the quantity for this Trip when accepted', async () => {
    const { api, itemId } = await aShopper([blueBand], [offer]);
    const trip = await validate(api);
    const { id } = trip.items[0].suggestions[0];

    const res = await api.post(`/api/trips/${trip.id}/items/${itemId}/suggestions/${id}/accept`);

    expect(res.status).toBe(200);
    expect(res.body.items[0]).toMatchObject({
      quantity: 2,
      best: { effectivePriceCents: 199 },
      suggestions: [],
      acceptedSuggestions: [id],
    });
    const confirmed = await api.post(`/api/trips/${trip.id}/confirm`);
    expect(confirmed.body.storeLists[0].items[0]).toMatchObject({ quantity: 2, option: { effectivePriceCents: 199 } });
    // Only this Trip: the List still asks for one, and a later Trip (after closing this one) suggests again.
    expect((await api.get('/api/list')).body.items[0].quantity).toBe(1);
    await api.post(`/api/trips/${trip.id}/close`);
    await api.patch(`/api/list/items/${itemId}`, { picked: true });
    expect((await validate(api)).items[0]).toMatchObject({ quantity: 1, suggestions: [{ id }] });
  });

  it('remembers a rejection on the Item, for later Offers too, until reset', async () => {
    const { api, itemId, ah } = await aShopper([blueBand], [offer]);
    const trip = await validate(api);

    const res = await api.post(`/api/trips/${trip.id}/items/${itemId}/suggestions/${trip.items[0].suggestions[0].id}/reject`);
    expect(res.status).toBe(200);
    expect(res.body.items[0]).toMatchObject({ quantity: 1, suggestions: [] });
    await api.post(`/api/trips/${trip.id}/confirm`);
    await api.patch(`/api/trips/${trip.id}/items/${itemId}`, { ticked: true });
    await api.post(`/api/trips/${trip.id}/close`);

    // Next week the Item is Picked again and AH runs 1+1 again.
    api.clock.set('2026-12-16T09:00:00Z');
    ah.offers = [anOffer(blueBand, { mechanism: onePlusOne, validFrom: '2026-12-14', validUntil: '2026-12-20' })];
    const again = itemId;
    await api.patch(`/api/list/items/${again}`, { picked: true });
    await api.post('/api/offers/fetch');
    expect((await validate(api)).items[0].suggestions).toEqual([]);

    await api.delete(`/api/list/items/${again}/rejected-suggestions`);
    expect((await validate(api)).items[0].suggestions).toMatchObject([{ kind: 'multibuy', quantity: 2 }]);
  });
});

describe('An Item taken off the Trip and validated again', () => {
  const offer = anOffer(blueBand, { mechanism: onePlusOne, description: '1+1 gratis' });

  /** Accepts the 1+1 for the Item, then takes the Item off the Trip with `takeOff`. */
  async function acceptedThenTakenOff(takeOff: (api: Api, tripId: number, itemId: number) => Promise<unknown>) {
    const { api, itemId } = await aShopper([blueBand], [offer]);
    const trip = await validate(api);
    await api.post(`/api/trips/${trip.id}/items/${itemId}/suggestions/multibuy-2/accept`);
    await takeOff(api, trip.id, itemId);
    return { api, tripId: trip.id as number, itemId };
  }

  it('comes back without what was decided for it on the Trip, so its suggestion can be taken again', async () => {
    const { api, tripId, itemId } = await acceptedThenTakenOff((api, tripId, itemId) =>
      api.delete(`/api/trips/${tripId}/items/${itemId}`),
    );
    await api.patch(`/api/list/items/${itemId}`, { picked: true });

    const again = (await api.post('/api/trips')).body;
    expect(again.items[0]).toMatchObject({ itemId, quantity: 1, acceptedSuggestions: [] });
    expect(again.items[0].suggestions).toMatchObject([{ id: 'multibuy-2' }]);

    const res = await api.post(`/api/trips/${tripId}/items/${itemId}/suggestions/multibuy-2/accept`);
    expect(res.status).toBe(200);
    expect(res.body.items[0]).toMatchObject({ quantity: 2, acceptedSuggestions: ['multibuy-2'] });
  });

  it('forgets an option rejected for it on the Trip', async () => {
    const { api, itemId } = await aShopper([blueBand], [offer]);
    const trip = await validate(api);
    await api.post(`/api/trips/${trip.id}/items/${itemId}/rejections`, { listingId: trip.items[0].best.listingId });
    await api.delete(`/api/trips/${trip.id}/items/${itemId}`);
    await api.patch(`/api/list/items/${itemId}`, { picked: true });

    const again = (await api.post('/api/trips')).body;
    expect(again.rejectedOptions).toEqual([]);
    expect(again.items.map((i: { itemId: number }) => i.itemId)).toEqual([itemId]);
  });

  it('comes back fresh after being removed from the List and listed again', async () => {
    const { api, tripId } = await acceptedThenTakenOff((api, _tripId, itemId) => api.delete(`/api/list/items/${itemId}`));
    const itemId = await add(api, blueBand);

    const again = (await api.post('/api/trips')).body;
    expect(again.items[0]).toMatchObject({ itemId, quantity: 1, acceptedSuggestions: [] });
    const res = await api.post(`/api/trips/${tripId}/items/${itemId}/suggestions/multibuy-2/accept`);
    expect(res.status).toBe(200);
  });
});
