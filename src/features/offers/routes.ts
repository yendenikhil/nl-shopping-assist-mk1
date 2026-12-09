import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { findListingById } from '../catalogue/listings.ts';
import { fetchOffersDaily } from './offer-fetch.ts';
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

  return routes;
}
