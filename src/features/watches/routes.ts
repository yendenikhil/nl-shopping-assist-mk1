import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { setWatch, UnknownListingError, watchedProducts, watchedProductsOnOffer } from './watches.ts';

export function watchRoutes(deps: AppDeps): Hono {
  const routes = new Hono();

  /** Every Watched Product: GET /api/watches -> { watches }. */
  routes.get('/watches', (c) => c.json({ watches: watchedProducts(deps.db, deps.clock.now()) }));

  /**
   * The banner: the Watched Products on Offer today, with their Offers -> { count, products }.
   * `count` is the number of Items on the List whose Product is Watched and on Offer ("N of your
   * Items are on Offer"); `products` also holds Watched Products with no Item on the List.
   */
  routes.get('/watches/on-offer', (c) => {
    const products = watchedProductsOnOffer(deps.db, deps.clock.now());
    return c.json({ count: products.reduce((total, product) => total + product.itemIds.length, 0), products });
  });

  /** Watch, or stop watching, the Product of a Listing (e.g. an Item's): { watched }. */
  routes.put('/watches/:listingId', async (c) => {
    const body = (await c.req.json().catch(() => undefined)) as { watched?: unknown } | undefined;
    if (typeof body?.watched !== 'boolean') return c.json({ error: 'watched must be true or false' }, 400);
    try {
      setWatch(deps.db, deps.clock, Number(c.req.param('listingId')), body.watched);
    } catch (error) {
      if (error instanceof UnknownListingError) return c.json({ error: error.message }, 404);
      throw error;
    }
    return c.json({ watched: body.watched });
  });

  return routes;
}
