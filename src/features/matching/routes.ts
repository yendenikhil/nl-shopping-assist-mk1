import { type Context, Hono } from 'hono';
import { announcing } from '../activity/announce.ts';
import type { AppDeps } from '../../deps.ts';
import { currentHousehold } from '../households/households.ts';
import {
  CannotLinkError,
  confirmMatch,
  linkListings,
  type DecidedMatch,
  DEFAULT_PAGE_SIZE,
  MatchNotPendingError,
  MAX_PAGE_SIZE,
  rejectMatch,
  reviewQueue,
  UnknownMatchError,
} from './review-queue.ts';

import { linkedProducts, unlinkListing } from './linked.ts';

export function matchingRoutes(deps: AppDeps): Hono {
  const routes = new Hono();

  /**
   * The Match review queue, one page at a time:
   * GET /api/matches/review?limit=20&offset=0 -> { total, limit, offset, matches }.
   */
  routes.get('/matches/review', (c) => {
    const limit = pageNumber(c.req.query('limit'), DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE);
    const offset = pageNumber(c.req.query('offset'), 0, 0, Number.MAX_SAFE_INTEGER);
    if (limit === undefined || offset === undefined) {
      return c.json({ error: `limit must be 1 to ${MAX_PAGE_SIZE} and offset 0 or more` }, 400);
    }
    const asked = c.req.query('scope');
    const scope = asked === 'list' || asked === 'mine' ? asked : 'all';
    return c.json(reviewQueue(deps.db, currentHousehold(), limit, offset, scope));
  });

  /**
   * "Same item": two Listings are one Product (#40): { listingId, otherListingId } -> { productId, listings }.
   * 409 when they cannot be one Product (both sell at a Store, or a Store brand item).
   */
  routes.post('/matches/link', async (c) => {
    const body = (await c.req.json().catch(() => undefined)) as { listingId?: unknown; otherListingId?: unknown } | undefined;
    if (!Number.isInteger(body?.listingId) || !Number.isInteger(body?.otherListingId)) {
      return c.json({ error: 'Send { listingId, otherListingId }' }, 400);
    }
    try {
      return c.json(announcing(c, deps.db, () => linkListings(deps.db, currentHousehold(), body!.listingId as number, body!.otherListingId as number, deps.clock.now())));
    } catch (error) {
      if (error instanceof UnknownMatchError) return c.json({ error: error.message }, 404);
      if (error instanceof CannotLinkError) return c.json({ error: error.message }, 409);
      throw error;
    }
  });

  /** The Linked tab: Products at 2+ Stores that are on the List or bought before. */
  routes.get('/matches/linked', (c) => c.json({ products: linkedProducts(deps.db, currentHousehold()) }));

  /** "Not the same": { listingId } leaves its Product and is never linked to it again -> { productId, listings }. */
  routes.post('/matches/unlink', async (c) => {
    const body = (await c.req.json().catch(() => undefined)) as { listingId?: unknown } | undefined;
    if (!Number.isInteger(body?.listingId)) return c.json({ error: 'Send { listingId }' }, 400);
    try {
      return c.json(announcing(c, deps.db, () => unlinkListing(deps.db, currentHousehold(), body!.listingId as number, deps.clock.now())));
    } catch (error) {
      if (error instanceof UnknownMatchError) return c.json({ error: error.message }, 404);
      if (error instanceof CannotLinkError) return c.json({ error: error.message }, 409);
      throw error;
    }
  });

  /** The Listing is the candidate Product: POST /api/matches/:id/confirm -> the decided Match. */
  routes.post('/matches/:id/confirm', (c) => decision(c, deps, () => confirmMatch(deps.db, currentHousehold(), matchId(c.req.param('id')), deps.clock.now())));

  /** The Listing is not the candidate Product; never asked again: POST /api/matches/:id/reject. */
  routes.post('/matches/:id/reject', (c) => decision(c, deps, () => rejectMatch(deps.db, currentHousehold(), matchId(c.req.param('id')), deps.clock.now())));

  return routes;
}

function decision(c: Context, deps: AppDeps, decide: () => DecidedMatch): Response {
  try {
    return c.json(announcing(c, deps.db, decide));
  } catch (error) {
    if (error instanceof UnknownMatchError) return Response.json({ error: error.message }, { status: 404 });
    if (error instanceof MatchNotPendingError) return Response.json({ error: error.message }, { status: 409 });
    throw error;
  }
}

function matchId(param: string): number {
  const id = Number(param);
  if (!Number.isInteger(id)) throw new UnknownMatchError(`No Match ${param}`);
  return id;
}

function pageNumber(value: string | undefined, fallback: number, min: number, max: number): number | undefined {
  if (value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : undefined;
}
