import { Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { autocomplete } from './autocomplete.ts';
import {
  addItem,
  listItems,
  MAX_QUANTITY,
  removeItem,
  setQuantity,
  swapProduct,
  UnknownItemError,
  UnknownProductError,
} from './running-list.ts';

export function listRoutes(deps: AppDeps): Hono {
  const routes = new Hono();

  /** The shared List: GET /api/list -> { items }, oldest first. */
  routes.get('/list', (c) => c.json({ items: listItems(deps.db) }));

  /**
   * Candidate Products to add: GET /api/list/autocomplete?q=melk bio -> { suggestions }.
   * Products added before come first (`previouslyAdded: true`).
   */
  routes.get('/list/autocomplete', (c) => c.json({ suggestions: autocomplete(deps.db, c.req.query('q') ?? '') }));

  /** Add a Product picked from search: { listingId, quantity? } (quantity defaults to 1). */
  routes.post('/list/items', async (c) => {
    try {
      const body = await jsonBody(c.req.raw);
      if (!Number.isInteger(body.listingId)) throw new BadRequestError('listingId must be an integer');
      const quantity = body.quantity === undefined ? 1 : parseQuantity(body.quantity);
      return c.json(addItem(deps.db, deps.clock, body.listingId as number, quantity), 201);
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Change an Item's quantity: { quantity } */
  routes.patch('/list/items/:id', async (c) => {
    try {
      const body = await jsonBody(c.req.raw);
      return c.json(setQuantity(deps.db, itemId(c.req.param('id')), parseQuantity(body.quantity)));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Swap an Item's Product for another variant, keeping its quantity: { listingId } */
  routes.put('/list/items/:id/product', async (c) => {
    try {
      const body = await jsonBody(c.req.raw);
      if (!Number.isInteger(body.listingId)) throw new BadRequestError('listingId must be an integer');
      return c.json(swapProduct(deps.db, deps.clock, itemId(c.req.param('id')), body.listingId as number));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Take an Item off the List. */
  routes.delete('/list/items/:id', (c) => {
    try {
      removeItem(deps.db, deps.clock, itemId(c.req.param('id')));
      return c.body(null, 204);
    } catch (error) {
      return errorResponse(error);
    }
  });

  return routes;
}

class BadRequestError extends Error {}

function errorResponse(error: unknown): Response {
  if (error instanceof UnknownItemError) return Response.json({ error: error.message }, { status: 404 });
  if (error instanceof UnknownProductError || error instanceof BadRequestError) {
    return Response.json({ error: error.message }, { status: 400 });
  }
  throw error;
}

async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => undefined);
  if (body && typeof body === 'object' && !Array.isArray(body)) return body as Record<string, unknown>;
  throw new BadRequestError('Expected a JSON object body');
}

function parseQuantity(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_QUANTITY) {
    throw new BadRequestError(`quantity must be a whole number from 1 to ${MAX_QUANTITY}`);
  }
  return value;
}

function itemId(param: string): number {
  const id = Number(param);
  if (!Number.isInteger(id)) throw new UnknownItemError(`No Item ${param} on the List`);
  return id;
}
