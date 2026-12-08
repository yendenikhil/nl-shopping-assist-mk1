/** Entry point: `npm run dev` / `npm start`. Serves the API under /api and the frontend from /public. */
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from './app.ts';
import { config, productionDeps } from './config.ts';

const app = createApp(productionDeps());
app.use('/*', serveStatic({ root: 'public' }));

serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(`NL Shopping Assist listening on http://${config.host}:${info.port} (db: ${config.databasePath})`);
});
