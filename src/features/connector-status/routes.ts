import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { brokenConnectors } from './connector-status.ts';
import { checkConnectorHealth } from './health-check.ts';

export function connectorStatusRoutes(deps: AppDeps): Hono {
  const routes = new Hono();

  /** The Stores showing "Connector broken". */
  routes.get('/connectors', (c) => c.json({ broken: brokenConnectors(deps.db) }));

  /** Run the daily health check now. Also run daily by the scheduler (see how-it-works). */
  routes.post('/connectors/health-check', async (c) => c.json({ connectors: await checkConnectorHealth(deps) }));

  return routes;
}
