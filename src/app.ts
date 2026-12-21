import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import type { AppDeps } from './deps.ts';
import { activityRoutes } from './features/activity/routes.ts';
import { aboutRoutes } from './features/about/routes.ts';
import { catalogueRoutes } from './features/catalogue/routes.ts';
import { connectorStatusRoutes } from './features/connector-status/routes.ts';
import { hideStoreFailuresFromMembers } from './features/connector-status/store-failure-details.ts';
import { gettingStartedRoutes } from './features/getting-started/routes.ts';
import { healthRoutes } from './features/health/routes.ts';
import { householdRoutes } from './features/households/routes.ts';
import { listRoutes } from './features/list/routes.ts';
import { checkOrigin, requireSignIn } from './features/members/auth.ts';
import { memberRoutes } from './features/members/routes.ts';
import { matchingRoutes } from './features/matching/routes.ts';
import { offerRoutes } from './features/offers/routes.ts';
import { settingsRoutes } from './features/settings/routes.ts';
import { updatesRoutes } from './features/updates/routes.ts';
import { tripRoutes } from './features/trips/routes.ts';
import { watchRoutes } from './features/watches/routes.ts';

/**
 * Builds the HTTP app. Each feature area lives in src/features/<area>/ and exposes a
 * `<area>Routes(deps)` Hono router; mount it here with one line, under /api/<area>-ish paths.
 * Static frontend files are served by src/server.ts, so tests exercise the API only.
 */
export function createApp(deps: AppDeps): Hono {
  const app = new Hono();

  // ADR-0013: the app sends its own headers, whatever proxy is in front.
  app.use('*', async (c, next) => {
    await next();
    c.header('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'");
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'same-origin');
    c.header('Strict-Transport-Security', 'max-age=31536000');
  });
  app.use('/api/*', checkOrigin);
  app.use('/api/*', requireSignIn(deps));
  app.use('/api/*', hideStoreFailuresFromMembers(deps));
  app.use('/api/*', bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.json({ error: 'Request too large' }, 413) }));

  app.route('/api', aboutRoutes(deps));
  app.route('/api', memberRoutes(deps));
  app.route('/api', householdRoutes(deps));
  app.route('/api', healthRoutes());
  app.route('/api', catalogueRoutes(deps));
  app.route('/api', listRoutes(deps));
  app.route('/api', activityRoutes(deps));
  app.route('/api', matchingRoutes(deps));
  app.route('/api', tripRoutes(deps));
  app.route('/api', settingsRoutes(deps));
  app.route('/api', updatesRoutes(deps));
  app.route('/api', offerRoutes(deps));
  app.route('/api', watchRoutes(deps));
  app.route('/api', connectorStatusRoutes(deps));
  app.route('/api', gettingStartedRoutes(deps));

  app.onError((error, c) => {
    // A refusal by a middleware (the origin check's 403) is the answer it chose.
    if (error instanceof HTTPException) return error.getResponse();
    console.error(error);
    return c.json({ error: 'Something went wrong' }, 500);
  });
  return app;
}
