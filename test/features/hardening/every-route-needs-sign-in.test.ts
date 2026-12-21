import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.ts';
import { FakeClock } from '../../../src/clock.ts';
import { openDatabase } from '../../../src/db/database.ts';

// ADR-0012/0013: login is always on. Walk every route the app registers (a new route is covered at once)
// and prove a stranger gets 401 from each, except the documented open ones.

const OPEN = (path: string) =>
  path === '/api/health' || path === '/api/setup' || path === '/api/login' || path.startsWith('/api/invitations/') || path.startsWith('/api/resets/');

describe('every /api route', () => {
  const clock = new FakeClock('2026-12-08T09:00:00Z');
  const app = createApp({ db: openDatabase(':memory:'), clock, priceSources: { connectors: [] }, sleep: async () => {} });
  const routes = app.routes.filter((route) => route.path.startsWith('/api') && route.method !== 'ALL' && !route.path.includes('*'));

  it('finds the routes', () => expect(routes.length).toBeGreaterThan(50));

  for (const route of routes) {
    const path = route.path.replace(/:[A-Za-z]+(\{[^}]*\})?\??/g, '1');
    if (OPEN(path)) continue;
    it(`${route.method} ${route.path} answers 401 to a stranger`, async () => {
      const res = await app.request(path, { method: route.method, headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }, body: ['GET', 'HEAD'].includes(route.method) ? undefined : '{}' });
      expect(res.status).toBe(401);
    });
  }
});
