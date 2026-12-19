import { describe, expect, it } from 'vitest';
import type { OfferMechanism, SourceListing, SourceOffer } from '../../../src/price-sources/price-source.ts';
import { aListing, anOffer, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// The List shows each Item the way the Trip does (#66): its best option from the comparison engine,
// with the Offer, On Offer or Usual price, and its Suggestions. From the last known prices only.

const botergoud = (store: SourceListing['store'], priceCents: number) =>
  aListing({ store, storeListingId: `${store}-boter`, name: 'Campina Botergoud gezouten', priceCents, sizeText: '250 g' });
const boterDirk = botergoud('dirk', 300);
const boterAh = botergoud('ah', 350);
const hagelDirk = aListing({ store: 'dirk', storeListingId: 'dirk-hagel', name: 'De Ruijter Hagelslag puur', priceCents: 389, sizeText: '390 g' });
const ahBoter = aListing({ store: 'ah', storeListingId: 'wi127487', name: 'AH Roomboter ongezouten', priceCents: 229, sizeText: '250 g' });

const onePlusOne: OfferMechanism = { kind: 'n_plus_m_free', buy: 1, free: 1 };

type Api = ReturnType<typeof createTestApp>;

/** Wednesday of the Bonus week 2026-12-07..13. */
async function aShopper(listings: SourceListing[], offers: SourceOffer[] = []) {
  const ah = new FakeConnector('ah', listings.filter((l) => l.store === 'ah'), offers);
  const api = createTestApp({ now: '2026-12-09T09:00:00Z', listings, connectors: [ah] });
  await api.post('/api/catalogue/import');
  return api;
}

async function add(api: Api, listing: SourceListing, quantity = 1): Promise<number> {
  const found = (await api.get(`/api/search?q=${encodeURIComponent(listing.name)}`)).body.results as Array<{
    id: number;
    store: { code: string };
  }>;
  const { id } = found.find((r) => r.store.code === listing.store)!;
  const itemId = (await api.post('/api/list/items', { listingId: id, quantity })).body.id as number;
  // The daily Offer fetch brings in the Offers on the List's Listings.
  await api.post('/api/offers/fetch');
  return itemId;
}

/** Sets this Listing's Product as the Item's fallback Product. */
async function withFallback(api: Api, itemId: number, listing: SourceListing): Promise<void> {
  const found = (await api.get(`/api/search?q=${encodeURIComponent(listing.name)}`)).body.results as Array<{
    id: number;
    store: { code: string };
  }>;
  const { id } = found.find((r) => r.store.code === listing.store)!;
  expect((await api.patch(`/api/list/items/${itemId}`, { fallbackListingId: id })).status).toBe(200);
}

async function listItem(api: Api, itemId: number) {
  const items = (await api.get('/api/list')).body.items as Array<{ id: number } & Record<string, any>>;
  return items.find((item) => item.id === itemId)!;
}

describe('An Item not on the Trip shows its best option', () => {
  it('at the cheapest Store, with its Effective price for the quantity, at the Usual price', async () => {
    const api = await aShopper([boterDirk, boterAh]);
    const itemId = await add(api, boterAh, 2);

    const item = await listItem(api, itemId);

    expect(item.comparison).toMatchObject({
      best: { store: { code: 'dirk', name: 'Dirk' }, effectivePriceCents: 600, offer: null, priceStatus: 'normal', usualPriceCents: 300 },
      cheapest: null,
      suggestions: [],
    });
  });

  it('On Offer, with the Offer and the Usual price, when the Offer makes it clearly cheaper', async () => {
    const offer = anOffer(boterAh, { mechanism: { kind: 'straight_price', priceCents: 249 }, description: 'voor 2.49' });
    const api = await aShopper([boterDirk, boterAh], [offer]);
    const itemId = await add(api, boterDirk);

    const item = await listItem(api, itemId);

    expect(item.comparison.best).toMatchObject({
      store: { code: 'ah' },
      effectivePriceCents: 249,
      priceStatus: 'on_offer',
      usualPriceCents: 350,
      offer: { description: 'voor 2.49', loyaltyCard: 'bonuskaart', validUntil: '2026-12-13' },
    });
  });

  it('keeps the List in the order the Items were added', async () => {
    const offer = anOffer(boterAh, { mechanism: { kind: 'straight_price', priceCents: 199 } });
    const api = await aShopper([hagelDirk, boterDirk, boterAh], [offer]);
    const hagelId = await add(api, hagelDirk);
    const boterId = await add(api, boterDirk);

    const ids = ((await api.get('/api/list')).body.items as Array<{ id: number }>).map((item) => item.id);

    expect(ids).toEqual([hagelId, boterId]);
  });

  it('with its multi-buy Suggestion, worded as on the Trip', async () => {
    const api = await aShopper([boterDirk, boterAh], [anOffer(boterAh, { mechanism: onePlusOne, description: '1+1 gratis' })]);
    const itemId = await add(api, boterDirk);

    const item = await listItem(api, itemId);

    expect(item.comparison.best).toMatchObject({ store: { code: 'dirk' }, effectivePriceCents: 300 });
    expect(item.comparison.suggestions).toEqual([
      expect.objectContaining({
        id: 'multibuy-2',
        kind: 'multibuy',
        quantity: 2,
        option: expect.objectContaining({
          store: { code: 'ah', name: 'AH' },
          effectivePriceCents: 350,
          offer: expect.objectContaining({ description: '1+1 gratis' }),
        }),
        savingsCents: 250,
      }),
    ]);
  });

  it('makes the same Suggestion, with the same id, as Validation does', async () => {
    const api = await aShopper([boterDirk, boterAh], [anOffer(boterAh, { mechanism: onePlusOne })]);
    const itemId = await add(api, boterDirk);
    const onList = (await listItem(api, itemId)).comparison.suggestions;

    const trip = (await api.post('/api/trips')).body;

    expect(trip.items[0].suggestions).toEqual(onList);
  });

  it('is not shown for a Store brand item, which is never compared', async () => {
    const api = await aShopper([ahBoter], [anOffer(ahBoter, { mechanism: onePlusOne })]);
    const itemId = await add(api, ahBoter);

    expect((await listItem(api, itemId)).comparison).toBeNull();
  });
});

describe('With no Trip open', () => {
  it('there is no cheaper-elsewhere note: the best option is the one to go for', async () => {
    const pindaDirk = aListing({ store: 'dirk', storeListingId: 'dirk-pinda', name: 'Calvé Pindakaas', priceCents: 339, sizeText: '350 g' });
    const pindaVomar = aListing({ store: 'vomar', storeListingId: 'vomar-duyvis', name: 'Duyvis Pindakaas', priceCents: 300, sizeText: '350 g' });
    const api = await aShopper([pindaDirk, pindaVomar]);
    const pindaId = await add(api, pindaDirk);
    await withFallback(api, pindaId, pindaVomar);

    const item = await listItem(api, pindaId);

    expect(item.comparison.cheapest).toBeNull();
  });
});

describe('An Item on the Trip', () => {
  it('has no List comparison and no Suggestions: the Trip shows them', async () => {
    const api = await aShopper([boterDirk, boterAh], [anOffer(boterAh, { mechanism: onePlusOne })]);
    const itemId = await add(api, boterDirk);
    await api.post('/api/trips');

    expect((await listItem(api, itemId)).comparison).toBeNull();
  });
});

describe('While a confirmed Trip is open', () => {
  const pindaDirk = aListing({ store: 'dirk', storeListingId: 'dirk-pinda', name: 'Calvé Pindakaas', priceCents: 339, sizeText: '350 g' });
  const pindaVomar = aListing({ store: 'vomar', storeListingId: 'vomar-pinda', name: 'Calvé Pindakaas', priceCents: 318, sizeText: '350 g' });

  it('the best option is chosen among its Stores, with the cheaper Store as a note', async () => {
    const api = await aShopper([hagelDirk, pindaDirk, pindaVomar]);
    await add(api, hagelDirk);
    const trip = (await api.post('/api/trips')).body;
    await api.post(`/api/trips/${trip.id}/confirm`);
    const pindaId = await add(api, pindaVomar);

    const item = await listItem(api, pindaId);

    // Vomar saves €0,21, under the €0,50 move threshold: extending the Trip would buy it at Dirk.
    expect(item.comparison.best).toMatchObject({ store: { code: 'dirk' }, effectivePriceCents: 339 });
    expect(item.comparison.cheapest).toMatchObject({ store: { code: 'vomar' }, effectivePriceCents: 318 });
  });

  it('a cheaper fallback Product at the Store the Item is bought at is no note', async () => {
    const pindaDuyvis = aListing({ store: 'dirk', storeListingId: 'dirk-duyvis', name: 'Duyvis Pindakaas', priceCents: 250, sizeText: '350 g' });
    const api = await aShopper([hagelDirk, pindaDirk, pindaDuyvis]);
    await add(api, hagelDirk);
    const trip = (await api.post('/api/trips')).body;
    await api.post(`/api/trips/${trip.id}/confirm`);
    const pindaId = await add(api, pindaDirk);
    await withFallback(api, pindaId, pindaDuyvis);

    const item = await listItem(api, pindaId);

    expect(item.comparison.best).toMatchObject({ store: { code: 'dirk' }, effectivePriceCents: 339 });
    expect(item.comparison.cheapest).toBeNull();
  });

  it('a dearer option at another Store is no note', async () => {
    const pindaDuyvis = aListing({ store: 'dirk', storeListingId: 'dirk-duyvis', name: 'Duyvis Pindakaas', priceCents: 250, sizeText: '350 g' });
    const api = await aShopper([hagelDirk, pindaVomar, pindaDuyvis]);
    await add(api, hagelDirk);
    const trip = (await api.post('/api/trips')).body;
    await api.post(`/api/trips/${trip.id}/confirm`);
    const pindaId = await add(api, pindaVomar);
    await withFallback(api, pindaId, pindaDuyvis);

    const item = await listItem(api, pindaId);

    // Vomar does not join the Trip for it: the fallback at Dirk is bought, and Vomar's €3,18 is no saving.
    expect(item.comparison.best).toMatchObject({ store: { code: 'dirk' }, effectivePriceCents: 250 });
    expect(item.comparison.cheapest).toBeNull();
  });

  it('what the List shows is what Validation then does', async () => {
    const api = await aShopper([hagelDirk, pindaDirk, pindaVomar]);
    await add(api, hagelDirk);
    const trip = (await api.post('/api/trips')).body;
    await api.post(`/api/trips/${trip.id}/confirm`);
    const pindaId = await add(api, pindaVomar);
    const { best } = (await listItem(api, pindaId)).comparison;

    const extended = (await api.post('/api/trips')).body;

    const onTrip = extended.storeLists.flatMap((l: any) => l.items).find((i: any) => i.itemId === pindaId);
    expect(onTrip.option).toEqual(best);
  });
});
