import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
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

  return routes;
}

function tripId(param: string): number {
  const id = Number(param);
  if (!Number.isInteger(id)) throw new UnknownTripError(`No Trip ${param}`);
  return id;
}

function errorResponse(error: unknown): Response {
  if (error instanceof UnknownTripError) return Response.json({ error: error.message }, { status: 404 });
  if (error instanceof EmptyListError || error instanceof TripNotDraftError) {
    return Response.json({ error: error.message }, { status: 409 });
  }
  throw error;
}
