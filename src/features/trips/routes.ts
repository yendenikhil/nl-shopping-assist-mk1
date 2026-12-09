import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import {
  confirmTrip,
  EmptyListError,
  excludeStore,
  getTrip,
  includeStore,
  InvalidTripChoiceError,
  latestTrip,
  rejectOption,
  restoreOption,
  TripNotDraftError,
  UnknownTripError,
  UnknownTripItemError,
  validateList,
} from './trips.ts';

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

  /** Reject one option for an Item, for this Trip only: the Trip comes back with the next best one. */
  routes.post('/trips/:id/items/:itemId/rejections', async (c) => {
    try {
      const body = await jsonBody(c.req.raw);
      return c.json(rejectOption(deps.db, tripId(c.req.param('id')), Number(c.req.param('itemId')), body.listingId));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Take back a rejection. */
  routes.delete('/trips/:id/items/:itemId/rejections/:listingId', (c) => {
    try {
      const { id, itemId, listingId } = c.req.param();
      return c.json(restoreOption(deps.db, tripId(id), Number(itemId), Number(listingId)));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Exclude a Store for this Trip: every Item is recalculated without it. */
  routes.post('/trips/:id/excluded-stores', async (c) => {
    try {
      const body = await jsonBody(c.req.raw);
      return c.json(excludeStore(deps.db, tripId(c.req.param('id')), body.store));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Take back a Store exclusion. */
  routes.delete('/trips/:id/excluded-stores/:store', (c) => {
    try {
      return c.json(includeStore(deps.db, tripId(c.req.param('id')), c.req.param('store')));
    } catch (error) {
      return errorResponse(error);
    }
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
  if (error instanceof UnknownTripError || error instanceof UnknownTripItemError) return Response.json({ error: error.message }, { status: 404 });
  if (error instanceof EmptyListError || error instanceof TripNotDraftError) {
    return Response.json({ error: error.message }, { status: 409 });
  }
  throw error;
}
