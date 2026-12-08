import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { BaselineImportError, importBaselineCatalogue } from './baseline-import.ts';
import { searchListings } from './search.ts';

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

  /** Search Listings at every Store: GET /api/search?q=campina boter */
  routes.get('/search', (c) => {
    const query = c.req.query('q') ?? '';
    return c.json({ results: searchListings(deps.db, query) });
  });

  return routes;
}
