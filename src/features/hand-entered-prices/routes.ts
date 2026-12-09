import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import {
  enterHandPrice,
  InvalidHandEnteredPriceError,
  listHandEnteredPrices,
  PriceInCatalogueError,
} from './hand-entered-prices.ts';

export function handEnteredPriceRoutes(deps: AppDeps): Hono {
  const routes = new Hono();

  /** Every hand-entered price, each flagged `stale` once it is more than 14 days old. */
  routes.get('/hand-entered-prices', (c) => c.json({ prices: listHandEnteredPrices(deps.db, deps.clock.now()) }));

  /** Enter (or re-enter) a Store's price for a Product: { listingId, store: 'vomar', priceCents }. */
  routes.post('/hand-entered-prices', async (c) => {
    const body = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    try {
      const { listingId, store, priceCents } = body;
      return c.json(enterHandPrice(deps.db, deps.clock.now(), { listingId, store, priceCents }), 201);
    } catch (error) {
      if (error instanceof InvalidHandEnteredPriceError) return c.json({ error: error.message }, 400);
      if (error instanceof PriceInCatalogueError) return c.json({ error: error.message }, 409);
      throw error;
    }
  });

  return routes;
}
