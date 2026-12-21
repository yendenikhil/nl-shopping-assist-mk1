/** Entry point: `npm run dev` / `npm start`. Serves the API under /api and the frontend from /public. */
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { createApp } from './app.ts';
import { config, productionDeps } from './config.ts';
import { ownerExists } from './features/members/members.ts';
import { announceSetupCode } from './features/members/setup-code.ts';
import { startScheduler } from './scheduler/run-scheduler.ts';

const deps = productionDeps();
// Until an Owner exists, every start writes a new setup code to the log (ADR-0012).
deps.setupCode = announceSetupCode(deps.db);
const app = createApp(deps);
// no-cache: the browser revalidates each page and script, so a changed frontend is never stale (#45).
app.use('/*', async (c, next) => {
  await next();
  if (!c.req.path.startsWith('/api/')) c.header('Cache-Control', 'no-cache');
});
// Until an Owner exists the app opens on the setup page; once one does, that page is gone.
const SETUP_FILES = ['/setup.html', '/setup.js', '/styles.css'];
const LOGIN_FILES = ['/login.html', '/login.js'];
app.use('/*', async (c, next) => {
  if (c.req.path.startsWith('/api/')) return next();
  const open = !ownerExists(deps.db);
  if (open && !SETUP_FILES.includes(c.req.path)) return c.redirect('/setup.html');
  if (!open && (c.req.path === '/setup.html' || c.req.path === '/setup.js')) return c.redirect('/');
  if (open && LOGIN_FILES.includes(c.req.path)) return c.redirect('/setup.html');
  return next();
});
// The Watches page became the Offers page (#60): old bookmarks keep working.
app.get('/watches.html', (c) => c.redirect('/offers.html', 301));
app.use('/*', serveStatic({ root: 'public' }));

serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(`Shopping Assist NL listening on http://${config.host}:${info.port} (db: ${config.databasePath})`);
});
startScheduler(deps);
