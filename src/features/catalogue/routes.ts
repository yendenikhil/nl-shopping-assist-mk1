import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { BaselineImportError, importBaselineCatalogue } from './baseline-import.ts';
import { listingOfferLookup } from '../offers/listing-offer.ts';
import type { Listing } from './listings.ts';
import { catalogueStatus } from './catalogue-freshness.ts';
import { CatalogueRefreshError, NotRefreshableError, refreshAllCatalogues, refreshCatalogue } from './catalogue-refresh.ts';
import { refreshStatuses } from './refresh-log.ts';
import { priceHistoryOf } from './price-history.ts';
import { searchListings } from './search.ts';
import { groupByProduct } from '../matching/products.ts';
import { pendingMatchesFor } from '../matching/review-queue.ts';

export function catalogueRoutes(deps: AppDeps): Hono {
  const routes = new Hono();

  /** Import the Baseline catalogue now. Also run daily by the scheduler (see README). */
  routes.post('/catalogue/import', async (c) => {
    try {
      return c.json(await importBaselineCatalogue(deps));
    } catch (error) {
      if (error instanceof BaselineImportError) return c.json({ error: error.message }, 502);
      throw error;
    }
  });

  /** Refresh one Store's Catalogue from the Store now: POST /api/catalogue/refresh/vomar */
  routes.post('/catalogue/refresh/:store', async (c) => {
    try {
      return c.json(await refreshCatalogue(deps, c.req.param('store')));
    } catch (error) {
      if (error instanceof NotRefreshableError) return c.json({ error: error.message }, 400);
      if (error instanceof CatalogueRefreshError) return c.json({ error: error.message, kind: error.kind }, 502);
      throw error;
    }
  });

  /** Refresh every Store that can be, one after another. */
  routes.post('/catalogue/refresh', async (c) => c.json({ refreshes: await refreshAllCatalogues(deps) }));

  /** Each Store's last successful Catalogue refresh and last attempt. */
  routes.get('/catalogue/refreshes', (c) => c.json({ refreshes: refreshStatuses(deps.db) }));

  /** How fresh the Baseline catalogue is: its file's date, the last import's, frozen Stores (#47, #48). */
  routes.get('/catalogue/status', (c) => c.json(catalogueStatus(deps.db, deps.clock.now())));

  /**
   * Search Listings at every Store: GET /api/search?q=campina boter
   * `results`: the ranked Listings; `products`: the same, grouped by Product across Stores;
   * `matches`: pending Matches of the Listings shown, to decide right there (#43). Every Listing
   * carries `offer`: its best running Offer (from a folder or the household's refresh) with
   * `onOffer`, or null (src/features/offers/listing-offer.ts).
   */
  routes.get('/search', (c) => {
    const query = c.req.query('q') ?? '';
    const results = searchListings(deps.db, query);
    const products = groupByProduct(deps.db, results);
    const shown = products.flatMap((product) => product.listings.map((listing) => listing.id));
    const offerOf = listingOfferLookup(deps.db, deps.clock.now());
    const withOffer = <T extends Listing>(listing: T) => ({ ...listing, offer: offerOf(listing) });
    return c.json({
      results: results.map(withOffer),
      products: products.map((product) => ({ ...product, listings: product.listings.map(withOffer) })),
      matches: pendingMatchesFor(deps.db, shown),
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
