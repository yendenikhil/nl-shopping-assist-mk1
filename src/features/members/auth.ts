/**
 * Login is always on (ADR-0012, ADR-0013): every /api route but a few answers 401 without a
 * sign-in, and the Household a request works on is the signed-in Member's. There is no setting,
 * proxy header or network that turns this off.
 */
import { csrf } from 'hono/csrf';
import type { MiddlewareHandler } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { forHousehold } from '../households/households.ts';
import { signedInMember } from './sign-ins.ts';

/** What a stranger may reach: the health check and the routes for signing in, setup, invitations and resets. */
const isOpen = (path: string): boolean =>
  path === '/api/health' || path === '/api/setup' || path === '/api/login' || path.startsWith('/api/invitations/') || path.startsWith('/api/resets/');

/** Every request that changes something must come from the app's own page (by `Origin` and `Sec-Fetch-Site`). */
export const checkOrigin: MiddlewareHandler = csrf();

/** What the sign-in check states for the routes after it. */
export type SignInVariables = { Variables: { member: number } };

export function requireSignIn(deps: AppDeps): MiddlewareHandler<SignInVariables> {
  return async (c, next) => {
    if (isOpen(c.req.path)) return next();
    const signedIn = signedInMember(deps.db, c, deps.clock.now());
    if (!signedIn) return c.json({ error: 'Sign in first' }, 401);
    c.set('member', signedIn.member);
    return forHousehold(signedIn.household, next, signedIn.member);
  };
}
