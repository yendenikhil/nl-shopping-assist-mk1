/** Entry point: `npm run dev` / `npm start`. Serves the API under /api and the frontend from /public. */
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from './app.ts';
import { config, productionDeps } from './config.ts';
import { startScheduler } from './scheduler/run-scheduler.ts';

const deps = productionDeps();
const app = createApp(deps);
// no-cache: the browser revalidates each page and script, so a changed frontend is never stale (#45).
app.use('/*', async (c, next) => {
  await next();
  if (!c.req.path.startsWith('/api/')) c.header('Cache-Control', 'no-cache');
});
// The Watches page became the Offers page (#60): old bookmarks keep working.
app.get('/watches.html', (c) => c.redirect('/offers.html', 301));
app.use('/*', serveStatic({ root: 'public' }));

serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(`NL Shopping Assist listening on http://${config.host}:${info.port} (db: ${config.databasePath})`);
});
startScheduler(deps);
