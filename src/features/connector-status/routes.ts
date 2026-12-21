import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { allStores } from '../catalogue/listings.ts';
import { brokenConnectors } from './connector-status.ts';
import { recordOpened } from './last-opened.ts';
import { lastingBlocks } from './store-blocks.ts';

export function connectorStatusRoutes(deps: AppDeps): Hono {
  const routes = new Hono();

  /**
   * The Stores showing "Connector broken", and the Stores the Installation stopped asking after a
   * lasting Block, with why: until the Owner allows them again.
   */
  routes.get('/connectors', (c) => {
    const names = new Map(allStores(deps.db).map((store) => [store.code, store.name]));
    const stopped = lastingBlocks(deps.db).map(({ store, since, reason }) => ({ store: { code: store, name: names.get(store) ?? store }, since, reason }));
    return c.json({ broken: brokenConnectors(deps.db), stopped });
  });

  /** A page was opened: the Installation is not forgotten (last-opened.ts). */
  routes.post('/opened', (c) => {
    recordOpened(deps.db, deps.clock.now());
    return c.body(null, 204);
  });

  return routes;
}
