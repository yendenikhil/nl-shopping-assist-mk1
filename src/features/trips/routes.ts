import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { MAX_LISTINGS_PER_REFRESH, refreshListingsById } from './live-refresh.ts';
import { listPurchases } from './purchases.ts';
import { backToDraft, closeTrip, NotOnStoreListError, removeFromTrip, setTicked, TickedItemError, validate } from './shopping.ts';
import {
  acceptSuggestion,
  confirmTrip,
  EmptyListError,
  excludeStore,
  getTrip,
  includeStore,
  InvalidTripChoiceError,
  latestTrip,
  NothingPickedError,
  recheckTrip,
  rejectOption,
  rejectSuggestion,
  restoreOption,
  TripNotDraftError,
  UnknownTripError,
  UnknownSuggestionError,
  TripNotConfirmedError,
  UnknownTripItemError,
} from './trips.ts';

export function tripRoutes(deps: AppDeps): Hono {
  const routes = new Hono();

  /**
   * Validate the List: creates a draft Trip with each Item's best option. While a confirmed Trip
   * is open, asks whether to extend it or replace it (`open: 'extend' | 'replace'`).
   */
  routes.post('/trips', async (c) => {
    try {
      const body = (await c.req.json().catch(() => undefined)) as { open?: unknown } | null | undefined;
      const result = await validate(deps, typeof body === 'object' && body !== null ? body.open : undefined);
      return c.json(result, 'choice' in result || result.status === 'confirmed' ? 200 : 201);
    } catch (error) {
      return errorResponse(error);
    }
  });

  /**
   * Fetch these Listings' prices and Offers live now, e.g. the ones search shows (#41):
   * { listingIds: number[] } -> { listings }. Best effort: a broken Connector leaves its prices as they were.
   */
  routes.post('/listings/refresh', async (c) => {
    const body = (await c.req.json().catch(() => undefined)) as { listingIds?: unknown } | undefined;
    const ids = body?.listingIds;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_LISTINGS_PER_REFRESH || !ids.every(Number.isInteger)) {
      return c.json({ error: `Send { listingIds: [...] }, 1 to ${MAX_LISTINGS_PER_REFRESH} Listing ids` }, 400);
    }
    return c.json({ listings: await refreshListingsById(deps, ids as number[]) });
  });

  /** The most recent Trip (404 before the first Validation). */
  routes.get('/trips/latest', (c) => {
    try {
      return c.json(latestTrip(deps.db, deps.clock.now()));
    } catch (error) {
      return errorResponse(error);
    }
  });

  routes.get('/trips/:id', (c) => {
    try {
      return c.json(getTrip(deps.db, tripId(c.req.param('id')), deps.clock.now()));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Confirm a draft Trip: freezes the plan and produces one Store list per Store. */
  routes.post('/trips/:id/confirm', (c) => {
    try {
      return c.json(confirmTrip(deps.db, deps.clock, tripId(c.req.param('id'))));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Back to draft from a confirmed Trip while nothing is ticked: Store assignments are planned again, decisions kept. */
  routes.post('/trips/:id/back-to-draft', (c) => {
    try {
      return c.json(backToDraft(deps.db, deps.clock, tripId(c.req.param('id'))));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Re-check an open Trip's prices now (live), e.g. the morning you shop: unticked Items are planned again. */
  routes.post('/trips/:id/recheck', async (c) => {
    try {
      return c.json(await recheckTrip(deps, tripId(c.req.param('id'))));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Reject one option for an Item, for this Trip only: the Trip comes back with the next best one. */
  routes.post('/trips/:id/items/:itemId/rejections', async (c) => {
    try {
      const body = await jsonBody(c.req.raw);
      return c.json(rejectOption(deps.db, tripId(c.req.param('id')), Number(c.req.param('itemId')), body.listingId, deps.clock.now()));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Tick an Item off its Store list in the shop, or untick it: `{ ticked: boolean }`. */
  routes.patch('/trips/:id/items/:itemId', async (c) => {
    const body = (await c.req.json().catch(() => undefined)) as { ticked?: unknown } | undefined;
    if (typeof body?.ticked !== 'boolean') return c.json({ error: 'Send { ticked: true | false }' }, 400);
    try {
      return c.json(setTicked(deps.db, deps.clock, tripId(c.req.param('id')), Number(c.req.param('itemId')), body.ticked));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Remove an unticked Item from the open Trip and the List (#42). */
  routes.delete('/trips/:id/items/:itemId', (c) => {
    try {
      return c.json(removeFromTrip(deps.db, deps.clock, tripId(c.req.param('id')), Number(c.req.param('itemId'))));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Take back a rejection. */
  routes.delete('/trips/:id/items/:itemId/rejections/:listingId', (c) => {
    try {
      const { id, itemId, listingId } = c.req.param();
      return c.json(restoreOption(deps.db, tripId(id), Number(itemId), Number(listingId), deps.clock.now()));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Close a confirmed Trip after shopping: every Item of the Trip leaves the List (unticked ones are dropped, not bought). */
  routes.post('/trips/:id/close', (c) => {
    try {
      return c.json(closeTrip(deps.db, deps.clock, tripId(c.req.param('id'))));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Accept a suggestion (e.g. an Upsize suggestion) for this Trip only. */
  routes.post('/trips/:id/items/:itemId/suggestions/:suggestionId/accept', (c) => {
    try {
      const { id, itemId, suggestionId } = c.req.param();
      return c.json(acceptSuggestion(deps.db, tripId(id), Number(itemId), suggestionId, deps.clock.now()));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Reject a suggestion: remembered on the Item, so it is not made again. */
  routes.post('/trips/:id/items/:itemId/suggestions/:suggestionId/reject', (c) => {
    try {
      const { id, itemId, suggestionId } = c.req.param();
      return c.json(rejectSuggestion(deps.db, deps.clock, tripId(id), Number(itemId), suggestionId));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Exclude a Store for this Trip: every Item is recalculated without it. */
  routes.post('/trips/:id/excluded-stores', async (c) => {
    try {
      const body = await jsonBody(c.req.raw);
      return c.json(excludeStore(deps.db, tripId(c.req.param('id')), body.store, deps.clock.now()));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Take back a Store exclusion. */
  routes.delete('/trips/:id/excluded-stores/:store', (c) => {
    try {
      return c.json(includeStore(deps.db, tripId(c.req.param('id')), c.req.param('store'), deps.clock.now()));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** The purchase record: ticked Items of closed Trips, newest first; `?since=<ISO 8601>` limits it. */
  routes.get('/purchases', (c) => {
    const since = c.req.query('since');
    if (since === undefined) return c.json({ purchases: listPurchases(deps.db) });
    const time = Date.parse(since);
    if (Number.isNaN(time)) return c.json({ error: 'since must be an ISO 8601 time' }, 400);
    return c.json({ purchases: listPurchases(deps.db, { since: new Date(time).toISOString() }) });
  });

  return routes;
}

async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => undefined);
  if (typeof body !== 'object' || body === null) throw new InvalidTripChoiceError('Expected a JSON object');
  return body as Record<string, unknown>;
}

function tripId(param: string): number {
  const id = Number(param);
  if (!Number.isInteger(id)) throw new UnknownTripError(`No Trip ${param}`);
  return id;
}

function errorResponse(error: unknown): Response {
  if (error instanceof InvalidTripChoiceError) return Response.json({ error: error.message }, { status: 400 });
  if (error instanceof UnknownTripError || error instanceof UnknownTripItemError || error instanceof NotOnStoreListError ||
    error instanceof UnknownSuggestionError) {
    return Response.json({ error: error.message }, { status: 404 });
  }
  if (error instanceof EmptyListError || error instanceof NothingPickedError || error instanceof TripNotDraftError || error instanceof TripNotConfirmedError ||
    error instanceof TickedItemError) {
    return Response.json({ error: error.message }, { status: 409 });
  }
  throw error;
}
