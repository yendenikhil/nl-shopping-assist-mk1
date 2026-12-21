import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { brokenConnectors } from './connector-status.ts';

export function connectorStatusRoutes(deps: AppDeps): Hono {
  const routes = new Hono();

  /** The Stores showing "Connector broken". */
  routes.get('/connectors', (c) => c.json({ broken: brokenConnectors(deps.db) }));

  return routes;
}
