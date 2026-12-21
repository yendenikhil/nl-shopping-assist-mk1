import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { currentHousehold } from '../households/households.ts';
import type { SignInVariables } from '../members/auth.ts';
import { gettingStarted, setHidden } from './getting-started.ts';

export function gettingStartedRoutes(deps: AppDeps): Hono<SignInVariables> {
  const routes = new Hono<SignInVariables>();

  /** The Getting started card for the signed-in Member: Store fill rows, checklist, welcome line, whether they hid it. */
  routes.get('/getting-started', (c) => c.json(gettingStarted(deps.db, currentHousehold(), c.get('member'), deps.clock.now())));

  /** { hidden: boolean }: hides the card for this Member only, or shows it again. */
  routes.put('/getting-started/hidden', async (c) => {
    const body: unknown = await c.req.json().catch(() => undefined);
    const hidden = typeof body === 'object' && body !== null ? (body as Record<string, unknown>).hidden : undefined;
    if (typeof hidden !== 'boolean') return c.json({ error: 'hidden must be true or false' }, 400);
    setHidden(deps.db, c.get('member'), hidden);
    return c.json({ hidden });
  });

  return routes;
}
