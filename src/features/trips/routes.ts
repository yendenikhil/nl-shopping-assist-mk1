import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { listPurchases } from './purchases.ts';
import { closeTrip, NotOnStoreListError, setTicked, TripNotConfirmedError } from './shopping.ts';
import { confirmTrip, EmptyListError, getTrip, latestTrip, TripNotDraftError, UnknownTripError, validateList } from './trips.ts';

export function tripRoutes(deps: AppDeps): Hono {
  const routes = new Hono();

  /** Validate the List: creates a draft Trip with each Item's best option. */
  routes.post('/trips', async (c) => {
    try {
      return c.json(await validateList(deps), 201);
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** The most recent Trip (404 before the first Validation). */
  routes.get('/trips/latest', (c) => {
    try {
      return c.json(latestTrip(deps.db));
    } catch (error) {
      return errorResponse(error);
    }
  });

  routes.get('/trips/:id', (c) => {
    try {
      return c.json(getTrip(deps.db, tripId(c.req.param('id'))));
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

  /** Close a confirmed Trip after shopping: ticked Items leave the List, unticked ones stay on it. */
  routes.post('/trips/:id/close', (c) => {
    try {
      return c.json(closeTrip(deps.db, deps.clock, tripId(c.req.param('id'))));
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

function tripId(param: string): number {
  const id = Number(param);
  if (!Number.isInteger(id)) throw new UnknownTripError(`No Trip ${param}`);
  return id;
}

function errorResponse(error: unknown): Response {
  if (error instanceof UnknownTripError || error instanceof NotOnStoreListError) return Response.json({ error: error.message }, { status: 404 });
  if (error instanceof EmptyListError || error instanceof TripNotDraftError || error instanceof TripNotConfirmedError) {
    return Response.json({ error: error.message }, { status: 409 });
  }
  throw error;
}
