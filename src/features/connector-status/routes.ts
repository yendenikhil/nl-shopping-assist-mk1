import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { currentHousehold } from '../households/households.ts';
import type { SignInVariables } from '../members/auth.ts';
import { isOwner } from '../members/members.ts';
import { chosenStores } from '../stores/chosen-stores.ts';
import { currentNotices, isNewerThanRunning } from '../updates/update-check.ts';
import { isStoreCode, type StoreCode } from '../../stores.ts';
import { allStores } from '../catalogue/listings.ts';
import { brokenConnectors } from './connector-status.ts';
import { recordOpened } from './last-opened.ts';
import { lastingBlocks } from './store-blocks.ts';

export function connectorStatusRoutes(deps: AppDeps): Hono<SignInVariables> {
  const routes = new Hono<SignInVariables>();

  /**
   * The Stores showing "Connector broken", and the Stores the Installation stopped asking after a
   * lasting Block, with why: until the Owner allows them again.
   */
  routes.get('/connectors', (c) => {
    const names = new Map(allStores(deps.db).map((store) => [store.code, store.name]));
    const stopped = lastingBlocks(deps.db).map(({ store, since, reason }) => ({ store: { code: store, name: names.get(store) ?? store }, since, reason }));
    // The notices read from GitHub (ADR-0015): a Withdrawn Store to everyone; a `broken` notice to the
    // Households that chose the Store and to Owners; "fixed in" a newer version to Owners.
    const notices = Object.entries(currentNotices(deps.db)).filter(([code]) => isStoreCode(code));
    const named = (code: string) => ({ code, name: names.get(code as StoreCode) ?? code });
    const chosen = new Set<string>(chosenStores(deps.db, currentHousehold()));
    const owner = isOwner(deps.db, c.get('member'));
    return c.json({
      broken: brokenConnectors(deps.db),
      stopped,
      withdrawn: notices.flatMap(([code, n]) => (n.withdrawn ? [{ store: named(code), ...n.withdrawn }] : [])),
      brokenNotices: notices.flatMap(([code, n]) => (n.broken && (owner || chosen.has(code)) ? [{ store: named(code), ...n.broken }] : [])),
      fixes: owner
        ? notices.flatMap(([code, n]) => (n.broken?.fixedIn && isNewerThanRunning(n.broken.fixedIn) ? [{ store: named(code), version: n.broken.fixedIn.slice(1) }] : []))
        : [],
    });
  });

  /** A page was opened: the Installation is not forgotten (last-opened.ts). */
  routes.post('/opened', (c) => {
    recordOpened(deps.db, deps.clock.now());
    return c.body(null, 204);
  });

  return routes;
}
