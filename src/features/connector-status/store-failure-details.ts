/**
 * Why a Store failed (an error such as `ECONNREFUSED`, with an address in it) is shown only to
 * Owners (ADR-0013); a Member sees that the Store isn't answering. Applied to every /api answer,
 * so a route that shows a Store's failure to a Member cannot be added by forgetting it.
 */
import type { MiddlewareHandler } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { isOwner } from '../members/members.ts';
import type { SignInVariables } from '../members/auth.ts';

/** JSON keys whose entries say why a Store failed: `{ store, error }`. */
const FAILURE_LISTS = new Set(['broken', 'brokenConnectors', 'refused']);

/** The same JSON without the `error` of each entry in the failure lists. */
export function withoutFailureDetails(value: unknown, key?: string): unknown {
  if (Array.isArray(value)) {
    const failures = key !== undefined && FAILURE_LISTS.has(key);
    return value.map((entry) => {
      const kept = withoutFailureDetails(entry);
      if (!failures || typeof kept !== 'object' || kept === null) return kept;
      const { error: _error, ...rest } = kept as Record<string, unknown>;
      return rest;
    });
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withoutFailureDetails(v, k)]));
  }
  return value;
}

export function hideStoreFailuresFromMembers(deps: Pick<AppDeps, 'db'>): MiddlewareHandler<SignInVariables> {
  return async (c, next) => {
    await next();
    const member = c.get('member');
    if (member === undefined || isOwner(deps.db, member)) return;
    if (!c.res.headers.get('content-type')?.includes('application/json')) return;
    const body: unknown = await c.res.clone().json().catch(() => undefined);
    if (body === undefined) return;
    const headers = new Headers(c.res.headers);
    headers.delete('content-length');
    c.res = new Response(JSON.stringify(withoutFailureDetails(body)), { status: c.res.status, headers });
  };
}
