import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { allStores, findListingById } from '../catalogue/listings.ts';
import { soldNowCheck } from '../catalogue/products.ts';
import { runningFolder } from './offer-folder.ts';
import { runningOffers } from './offers.ts';
import { normaliseForSearch } from '../catalogue/search-text.ts';
import { STORE_OFFERS_PAGE } from '../../stores.ts';
import { currentHousehold } from '../households/households.ts';
import { storesInUse } from '../stores/chosen-stores.ts';

export function offerRoutes(deps: AppDeps): Hono {
  const routes = new Hono();

  /** Offers running today, with their Listing. */
  routes.get('/offers', (c) => {
    const inUse = storesInUse(deps.db, currentHousehold(deps));
    const offers = runningOffers(deps.db, deps.clock.now()).flatMap((offer) => {
      const listing = findListingById(deps.db, offer.listingId);
      if (!listing || !inUse.includes(listing.store.code)) return [];
      const { listingId, ...terms } = offer;
      return [{ listingId, store: listing.store, name: listing.name, priceCents: listing.priceCents, ...terms }];
    });
    return c.json({ offers });
  });

  /**
   * This week's Offers, the Offers tab: GET /api/offers/this-week?q= -> { stores: [{ store: { code,
   * name, url }, offers }] }. The folder Offers running today by Store (Stores without a match are
   * left out), searched by name (the Offer's, or its Listing's; case and accents ignored).
   * `inCatalogue` is true when the Offer is on a Listing the Store sells now, which "+ add to List" adds with
   * POST /api/list/items { listingId }. Not in the catalogue (a product the catalogue lacks, a
   * group Offer, a Listing no longer sold): `listingId` null, no adding; `url` is the Offer's link at the Store, or the
   * Store's Offers page for a group Offer.
   */
  routes.get('/offers/this-week', (c) => {
    const words = normaliseForSearch(c.req.query('q') ?? '').split(' ').filter(Boolean);
    const running = runningFolder(deps.db, deps.clock.now());
    const sold = soldNowCheck(deps.db);
    const inUse = storesInUse(deps.db, currentHousehold(deps));
    const stores = allStores(deps.db).flatMap((store) => {
      if (!inUse.includes(store.code)) return [];
      const offers = running
        .filter((offer) => offer.store === store.code)
        .map((offer) => ({ ...offer, listing: offer.listingId === null ? undefined : findListingById(deps.db, offer.listingId) }))
        .filter(({ name, listing }) => {
          const text = normaliseForSearch(`${name} ${listing?.name ?? ''}`);
          return words.every((word) => text.includes(word));
        })
        .map(({ store: _store, listing, ...offer }) => {
          // A Listing the Store no longer sells cannot be added, so it is shown as one the catalogue lacks.
          const listingId = listing && sold(listing) ? offer.listingId : null;
          return { ...offer, listingId, url: offer.url ?? STORE_OFFERS_PAGE[store.code], inCatalogue: listingId !== null };
        });
      return offers.length ? [{ store: { code: store.code, name: store.name, url: STORE_OFFERS_PAGE[store.code] }, offers }] : [];
    });
    return c.json({ stores });
  });

  return routes;
}
