// The real Dirk Connector (over recordings) behind the HTTP API: it updates the Listing the
// Baseline catalogue already has, and its Offer counts in Validation.
import { expect, it } from 'vitest';
import { fakeDirk } from '../../support/fake-dirk.ts';
import { aListing } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

it("prices a List Item with Dirk's current price and Offer after the daily Offer fetch", async () => {
  const api = createTestApp({
    now: '2026-12-08T09:00:00Z',
    connectors: [fakeDirk().connector],
    listings: [
      aListing({ store: 'dirk', storeListingId: '59498', name: 'Hak Rode kool met stukjes appel', priceCents: 229, sizeText: '355 g' }),
    ],
  });
  await api.post('/api/catalogue/import');
  const [found] = (await api.get('/api/search?q=rode+kool')).body.results;
  await api.post('/api/list/items', { listingId: found.id, quantity: 2 });

  const fetched = await api.post('/api/offers/fetch');
  const trip = await api.post('/api/trips');

  expect(fetched.body.connectors).toEqual([{ store: 'dirk', ok: true, listings: 1, offers: 1 }]);
  expect((await api.get('/api/search?q=rode+kool')).body.results).toEqual([
    expect.objectContaining({ id: found.id, priceCents: 219 }),
  ]);
  expect(trip.body.items[0].best).toMatchObject({
    effectivePriceCents: 178,
    offer: { description: 'STUNTPRIJS voor 0.89', loyaltyCard: null },
  });
});
