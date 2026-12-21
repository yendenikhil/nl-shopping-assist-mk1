import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { currentHousehold } from '../households/households.ts';
import { watchedProducts, watchedProductsOnOffer } from './watches.ts';

export function watchRoutes(deps: AppDeps): Hono {
  const routes = new Hono();

  /** Every watched Product (the List's chosen and fallback Products): GET /api/watches -> { watches }. */
  routes.get('/watches', (c) => c.json({ watches: watchedProducts(deps.db, currentHousehold(deps), deps.clock.now()) }));

  /**
   * The banner: the watched Products on Offer today, with their Offers -> { count, products }.
   * `count` is the number of Items on the List with a chosen or fallback Product on Offer ("N of
   * your Items are on Offer"), Picked or not.
   */
  routes.get('/watches/on-offer', (c) => {
    const products = watchedProductsOnOffer(deps.db, currentHousehold(deps), deps.clock.now());
    return c.json({ count: new Set(products.flatMap((product) => product.itemIds)).size, products });
  });

  return routes;
}
