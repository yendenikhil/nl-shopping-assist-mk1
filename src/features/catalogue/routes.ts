import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { BaselineImportError, importBaselineCatalogue } from './baseline-import.ts';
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

  /**
   * Search Listings at every Store: GET /api/search?q=campina boter
   * `results`: the ranked Listings; `products`: the same, grouped by Product across Stores;
   * `matches`: pending Matches of the Listings shown, to decide right there (#43).
   */
  routes.get('/search', (c) => {
    const query = c.req.query('q') ?? '';
    const results = searchListings(deps.db, query);
    const products = groupByProduct(deps.db, results);
    const shown = products.flatMap((product) => product.listings.map((listing) => listing.id));
    return c.json({ results, products, matches: pendingMatchesFor(deps.db, shown) });
  });

  /** A Listing's Price history, oldest first: GET /api/listings/12/price-history */
  routes.get('/listings/:id/price-history', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id)) return c.json({ error: 'Listing id must be a number' }, 400);
    return c.json({ points: priceHistoryOf(deps.db, id) });
  });

  return routes;
}
