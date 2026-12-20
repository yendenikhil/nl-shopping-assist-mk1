import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';

/** Where the source code and the licence are (AGPL-3.0-or-later, ADR-0008). A changed copy points to its own with SOURCE_URL. */
const DEFAULT_SOURCE_URL = 'https://github.com/yendenikhil/nl-shopping-assist-mk1';

export function aboutRoutes(_deps: AppDeps): Hono {
  const app = new Hono();
  app.get('/about', (c) => c.json({ sourceUrl: process.env.SOURCE_URL || DEFAULT_SOURCE_URL }));
  return app;
}
