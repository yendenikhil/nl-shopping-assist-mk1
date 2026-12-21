import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { VERSION } from '../../price-sources/user-agent.ts';
import type { SignInVariables } from '../members/auth.ts';
import { isOwner } from '../members/members.ts';
import { newerRelease, setUpdateChecks, updateChecksOn } from './update-check.ts';

export function updatesRoutes(deps: AppDeps): Hono<SignInVariables> {
  const routes = new Hono<SignInVariables>();

  /**
   * The running version to every signed-in Member; to an Owner also whether the daily check is on and
   * the newer stable release it found, if any (ADR-0015).
   */
  routes.get('/updates', (c) => {
    if (!isOwner(deps.db, c.get('member'))) return c.json({ version: VERSION });
    return c.json({ version: VERSION, enabled: updateChecksOn(deps.db), newer: newerRelease(deps.db) });
  });

  /** An Owner turns the daily check on or off: { enabled }. Off also stops withdrawals reaching this Installation. */
  routes.patch('/updates', async (c) => {
    if (!isOwner(deps.db, c.get('member'))) return c.json({ error: 'Only an Owner can do that' }, 403);
    const body: unknown = await c.req.json().catch(() => undefined);
    const enabled = (body as { enabled?: unknown } | undefined)?.enabled;
    if (typeof enabled !== 'boolean') return c.json({ error: 'enabled must be true or false' }, 400);
    setUpdateChecks(deps.db, enabled);
    return c.json({ version: VERSION, enabled, newer: newerRelease(deps.db) });
  });

  return routes;
}
