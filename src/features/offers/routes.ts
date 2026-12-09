import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { allStores, findListingById } from '../catalogue/listings.ts';
import { fetchOffersDaily } from './offer-fetch.ts';
import { runningFolder } from './offer-folder.ts';
import { runningOffers } from './offers.ts';

export function offerRoutes(deps: AppDeps): Hono {
  const routes = new Hono();

  /** Run the daily Offer fetch now. Also run daily by the scheduler (see README). */
  routes.post('/offers/fetch', async (c) => c.json(await fetchOffersDaily(deps)));

  /** Offers running today, with their Listing. */
  routes.get('/offers', (c) => {
    const offers = runningOffers(deps.db, deps.clock.now()).flatMap((offer) => {
      const listing = findListingById(deps.db, offer.listingId);
      if (!listing) return [];
      const { listingId, ...terms } = offer;
      return [{ listingId, store: listing.store, name: listing.name, priceCents: listing.priceCents, ...terms }];
    });
    return c.json({ offers });
  });

  /**
   * The Offer folders' Offers running today, whatever the household buys: GET /api/offers/folder.
   * `listingId` is the Listing the Offer is on; null for a product the catalogue lacks (it attaches
   * once the catalogue has it) and for a group Offer (browsing only). `mechanism` is null when the
   * Store's text is not one.
   */
  routes.get('/offers/folder', (c) => {
    const stores = new Map(allStores(deps.db).map((store) => [store.code, store]));
    const offers = runningFolder(deps.db, deps.clock.now()).flatMap(({ store, ...offer }) => {
      const known = stores.get(store);
      return known ? [{ store: { code: known.code, name: known.name }, ...offer }] : [];
    });
    return c.json({ offers });
  });

  return routes;
}
