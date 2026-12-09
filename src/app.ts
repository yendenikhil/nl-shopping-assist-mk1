import { Hono } from 'hono';
import type { AppDeps } from './deps.ts';
import { catalogueRoutes } from './features/catalogue/routes.ts';
import { connectorStatusRoutes } from './features/connector-status/routes.ts';
import { handEnteredPriceRoutes } from './features/hand-entered-prices/routes.ts';
import { listRoutes } from './features/list/routes.ts';
import { matchingRoutes } from './features/matching/routes.ts';
import { offerRoutes } from './features/offers/routes.ts';
import { settingsRoutes } from './features/settings/routes.ts';
import { tripRoutes } from './features/trips/routes.ts';
import { watchRoutes } from './features/watches/routes.ts';

/**
 * Builds the HTTP app. Each feature area lives in src/features/<area>/ and exposes a
 * `<area>Routes(deps)` Hono router; mount it here with one line, under /api/<area>-ish paths.
 * Static frontend files are served by src/server.ts, so tests exercise the API only.
 */
export function createApp(deps: AppDeps): Hono {
  const app = new Hono();

  app.route('/api', catalogueRoutes(deps));
  app.route('/api', listRoutes(deps));
  app.route('/api', matchingRoutes(deps));
  app.route('/api', tripRoutes(deps));
  app.route('/api', handEnteredPriceRoutes(deps));
  app.route('/api', settingsRoutes(deps));
  app.route('/api', offerRoutes(deps));
  app.route('/api', watchRoutes(deps));
  app.route('/api', connectorStatusRoutes(deps));

  app.onError((error, c) => {
    console.error(error);
    return c.json({ error: error.message }, 500);
  });
  return app;
}
