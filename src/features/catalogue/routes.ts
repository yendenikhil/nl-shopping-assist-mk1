import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { listingOfferLookup } from '../offers/listing-offer.ts';
import type { Listing } from './listings.ts';
import { catalogueStatus } from './catalogue-freshness.ts';
import { refreshStatuses } from './refresh-log.ts';
import { priceHistoryOf } from './price-history.ts';
import { searchListings } from './search.ts';
import { groupByProduct } from '../matching/products.ts';
import { currentHousehold } from '../households/households.ts';
import { pendingMatchesFor } from '../matching/review-queue.ts';
import { storesStillComing } from '../getting-started/getting-started.ts';
import { storesInUse } from '../stores/chosen-stores.ts';

export function catalogueRoutes(deps: AppDeps): Hono {
  const routes = new Hono();

  /** Each Store's last successful Catalogue refresh and last attempt. */
  routes.get('/catalogue/refreshes', (c) => c.json({ refreshes: refreshStatuses(deps.db) }));

  /** The Stores whose prices may be old: not refreshed for more than 8 days, or never. */
  routes.get('/catalogue/status', (c) => c.json(catalogueStatus(deps.db, deps.clock.now(), storesInUse(deps.db, currentHousehold()))));

  /**
   * Search Listings at every Store: GET /api/search?q=campina boter
   * `results`: the ranked Listings; `products`: the same, grouped by Product across Stores;
   * `matches`: pending Matches of the Listings shown, to decide right there (#43). Every Listing
   * carries `offer`: its best running Offer (from a folder or the household's refresh) with
   * `onOffer`, or null (src/features/offers/listing-offer.ts).
   */
  routes.get('/search', (c) => {
    const query = c.req.query('q') ?? '';
    const results = searchListings(deps.db, query, undefined, storesInUse(deps.db, currentHousehold()));
    const products = groupByProduct(deps.db, currentHousehold(), results);
    const shown = products.flatMap((product) => product.listings.map((listing) => listing.id));
    const offerOf = listingOfferLookup(deps.db, deps.clock.now());
    const withOffer = <T extends Listing>(listing: T) => ({ ...listing, offer: offerOf(listing) });
    return c.json({
      results: results.map(withOffer),
      products: products.map((product) => ({ ...product, listings: product.listings.map(withOffer) })),
      matches: pendingMatchesFor(deps.db, currentHousehold(), shown),
      /** Stores of this Household still on their first fill, with about how many minutes are left. */
      stillComing: storesStillComing(deps.db, currentHousehold(), deps.clock.now()),
    });
  });

  /** A Listing's Price history, oldest first: GET /api/listings/12/price-history */
  routes.get('/listings/:id/price-history', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id)) return c.json({ error: 'Listing id must be a number' }, 400);
    return c.json({ points: priceHistoryOf(deps.db, id) });
  });

  return routes;
}
