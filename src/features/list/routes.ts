import { withdrawnStores } from '../updates/update-check.ts';
import { type Context, Hono } from 'hono';
import type { AppDeps } from '../../deps.ts';
import { currentHousehold } from '../households/households.ts';
import { storesInUse } from '../stores/chosen-stores.ts';
import { listingOfferLookup } from '../offers/listing-offer.ts';
import { countLeavingOpenTrip, dropFromOpenTrip, syncQuantityToOpenTrip } from '../trips/trips.ts';
import { checkListPrices, itemsOnlyAtUnusedStore, listComparisons, rejectListSuggestion, SuggestionNoLongerHoldsError, takeSuggestion } from '../trips/list-side.ts';
import { autocomplete, type Candidate, sameItemCandidates } from './autocomplete.ts';
import { onePriceCheckAtATime, PriceCheckRunningError } from '../trips/price-check-lock.ts';
import { jumboSearch, SearchingTooOftenError } from './jumbo-search.ts';
import { rejectedSuggestions, resetRejectedSuggestions } from './rejected-suggestions.ts';
import { type Change, type Intent, recordingListChange, recordingRejections } from './list-changes.ts';
import {
  addItem,
  InvalidItemError,
  ItemOnTripError,
  type ItemKind,
  findItemOnList,
  listItems,
  MAX_QUANTITY,
  chosenListing,
  type ProductRef,
  removeItem,
  requireItemOf,
  setAllPicked,
  setFallback,
  setPicked,
  setQuantity,
  swapProduct,
  UnknownItemError,
  UnknownProductError,
} from './running-list.ts';

export function listRoutes(deps: AppDeps): Hono {
  const routes = new Hono();
  /** The id in the path, of an Item of this Household. */
  const ownItemId = (param: string): number => {
    const id = itemId(param);
    requireItemOf(deps.db, currentHousehold(), id);
    return id;
  };

  /**
   * Makes a List change and writes its Activity entry in the same transaction (ADR-0016). The entry's id
   * goes in the `X-Activity-Entry` header, for the undo bar; a change that changes nothing has none.
   */
  const recorded = <T>(c: Context, intent: Intent, work: () => T, extra?: () => Change[]): T => {
    const { result, entry } = recordingListChange(deps.db, deps.clock, intent, work, extra);
    if (entry !== undefined) c.header('X-Activity-Entry', String(entry));
    return result;
  };

  /** A change of the Suggestions rejected for an Item, as an Activity entry keeps it. */
  const rejecting = <T>(c: Context, id: number, work: () => T): T => {
    const { result, entry } = recordingRejections(deps.db, deps.clock, id, work);
    if (entry !== undefined) c.header('X-Activity-Entry', String(entry));
    return result;
  };

  /**
   * The shared List: GET /api/list -> { items, noStoreToCompare }, oldest first. `noStoreToCompare`:
   * the Household uses no Store (the Owner or a Block took away its last), so nothing is compared (ADR-0014).
   */
  routes.get('/list', (c) => c.json({ items: listView(deps), noStoreToCompare: storesInUse(deps.db, currentHousehold()).length === 0 }));

  /**
   * Candidate Products to add: GET /api/list/autocomplete?q=melk bio -> { candidates }.
   * Products added before come first (`previouslyAdded: true`).
   */
  routes.get('/list/autocomplete', (c) => c.json({ candidates: withOffers(deps, autocomplete(deps.db, currentHousehold(), c.req.query('q') ?? '')) }));

  /**
   * What Jumbo's own search adds to those (#82): GET /api/list/autocomplete/jumbo?q=... -> { candidates }.
   * The page asks once the shopper pauses, and appends the answer; a Jumbo that fails adds nothing.
   */
  const searchJumbo = jumboSearch(deps);
  routes.get('/list/autocomplete/jumbo', async (c) => {
    try {
      return c.json({ candidates: withOffers(deps, await searchJumbo(c.req.query('q') ?? '')) });
    } catch (error) {
      // At most one search of Jumbo every 2 s per sign-in (ADR-0013): Jumbo is not asked, the local Candidates
      // answer, and the page may ask again after `retryAfterMs`.
      if (error instanceof SearchingTooOftenError) {
        const candidates = withOffers(deps, autocomplete(deps.db, currentHousehold(), c.req.query('q') ?? ''));
        return c.json({ error: error.message, retryAfterMs: SearchingTooOftenError.RETRY_AFTER_MS, candidates }, 429);
      }
      throw error;
    }
  });

  /**
   * The "+ same item" picker (#61): GET /api/list/items/:id/same-item-candidates?q=... -> { candidates },
   * Listings at Stores the Item's Product is not sold at yet, each with its Store link (`url`).
   */
  routes.get('/list/items/:id/same-item-candidates', (c) => {
    try {
      return c.json({ candidates: sameItemCandidates(deps.db, currentHousehold(), ownItemId(c.req.param('id')), c.req.query('q') ?? '') });
    } catch (error) {
      return errorResponse(error);
    }
  });

  /**
   * Add a Product or Store brand item picked from search: { listingId, quantity?, kind? }.
   * quantity defaults to 1; kind ('product' | 'store_brand') defaults to what the Listing is.
   */
  routes.post('/list/items', async (c) => {
    try {
      const body = await jsonBody(c.req.raw);
      if (!Number.isInteger(body.listingId)) throw new BadRequestError('listingId must be an integer');
      const quantity = body.quantity === undefined ? 1 : parseQuantity(body.quantity);
      const kind = parseKind(body.kind);
      const item = recorded(c, 'add', () => addItem(deps.db, currentHousehold(), deps.clock, body.listingId as number, quantity, kind));
      // Added again while on the open Trip: the Trip takes the new quantity, as for a PATCH.
      if (item.onTrip) await syncQuantityToOpenTrip(deps, item.id);
      return c.json(findItemOnList(deps.db, item.id), 201);
    } catch (error) {
      return errorResponse(error);
    }
  });

  /**
   * Change an Item: { quantity?, fallbackListingId?, picked? }, at least one. fallbackListingId sets
   * the fallback Product to that Listing; null clears it. All or nothing.
   */
  routes.patch('/list/items/:id', async (c) => {
    try {
      const body = await jsonBody(c.req.raw);
      const id = ownItemId(c.req.param('id'));
      const hasQuantity = body.quantity !== undefined;
      const hasFallback = body.fallbackListingId !== undefined;
      const hasPicked = body.picked !== undefined;
      if (!hasQuantity && !hasFallback && !hasPicked) {
        throw new BadRequestError('Give a quantity, a fallbackListingId or picked');
      }
      if (hasPicked && typeof body.picked !== 'boolean') throw new BadRequestError('picked must be true or false');
      const quantity = hasQuantity ? parseQuantity(body.quantity) : undefined;
      const fallbackListingId = hasFallback ? parseFallbackListingId(body.fallbackListingId) : undefined;
      recorded(c, 'edit', () => {
        if (fallbackListingId !== undefined) setFallback(deps.db, id, fallbackListingId);
        if (quantity !== undefined) setQuantity(deps.db, id, quantity);
        if (hasPicked) setPicked(deps.db, id, body.picked as boolean);
      });
      // The List's quantity is the Trip's quantity (the open Trip plans the Item again).
      if (quantity !== undefined) await syncQuantityToOpenTrip(deps, id);
      return c.json(findItemOnList(deps.db, id));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Check all / none: { picked: boolean } picks or unpicks every Item on the List. */
  routes.post('/list/picked', async (c) => {
    try {
      const body = await jsonBody(c.req.raw);
      if (typeof body.picked !== 'boolean') throw new BadRequestError('picked must be true or false');
      recorded(c, 'pick-all', () => setAllPicked(deps.db, currentHousehold(), body.picked as boolean));
      return c.json({ items: listItems(deps.db, currentHousehold()) });
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Swap an Item's Product for another variant, keeping its quantity: { listingId } */
  routes.put('/list/items/:id/product', async (c) => {
    try {
      const body = await jsonBody(c.req.raw);
      if (!Number.isInteger(body.listingId)) throw new BadRequestError('listingId must be an integer');
      const id = ownItemId(c.req.param('id'));
      return c.json(recorded(c, 'swap', () => swapProduct(deps.db, deps.clock, id, body.listingId as number)));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /**
   * "Take it" on a List Suggestion (#66): validates this one Item with the Suggestion accepted, onto
   * the open Trip or a new draft (201) -> { store, newStoreList, startedTrip, trip }. 409 when the
   * Suggestion no longer holds or the Item is on the Trip already.
   */
  routes.post('/list/items/:id/suggestions/:suggestionId/take', async (c) => {
    try {
      const taken = await takeSuggestion(deps, ownItemId(c.req.param('id')), c.req.param('suggestionId'), (entry) => c.header('X-Activity-Entry', String(entry)));
      return c.json(taken, taken.startedTrip ? 201 : 200);
    } catch (error) {
      return errorResponse(error);
    }
  });

  /**
   * "Check prices" on the List (#68): a Price check of every Item's Listings, then the open Trip's
   * unticked part replanned -> { checkedAt, trip: { id, changedItems } | null, stores: [{ store, checked, unchecked }] }.
   */
  routes.post('/list/price-check', async (c) => {
    try {
      return c.json(await onePriceCheckAtATime(() => checkListPrices(deps)));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** "No thanks" on a List Suggestion: rejected for good, as on the Trip -> the Item as the List shows it. */
  routes.post('/list/items/:id/suggestions/:suggestionId/reject', (c) => {
    try {
      const id = ownItemId(c.req.param('id'));
      rejecting(c, id, () => rejectListSuggestion(deps.db, currentHousehold(), deps.clock, id, c.req.param('suggestionId')));
      return c.json(listView(deps).find((item) => item.id === id));
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Item settings: forget the suggestions rejected for this Item, so they can be made again. */
  routes.delete('/list/items/:id/rejected-suggestions', (c) => {
    try {
      const id = ownItemId(c.req.param('id'));
      return c.json(
        rejecting(c, id, () => {
          findItemOnList(deps.db, id);
          resetRejectedSuggestions(deps.db, id);
          return findItemOnList(deps.db, id);
        }),
      );
    } catch (error) {
      return errorResponse(error);
    }
  });

  /** Clear all, step 1 (the confirm): how many Items are on the List and how many would leave the open Trip. */
  routes.get('/list/clear-all', (c) => {
    const ids = listItems(deps.db, currentHousehold()).map((item) => item.id);
    return c.json({ itemsOnList: ids.length, itemsLeavingTrip: countLeavingOpenTrip(deps.db, currentHousehold(), ids) });
  });

  /** Clear all: removes every Item; the unticked ones also leave the open Trip, the ticked ones stay on it. */
  routes.delete('/list', (c) => {
    const result = recorded(c, 'clear', () => {
      const ids = listItems(deps.db, currentHousehold()).map((item) => item.id);
      const takenOffTrip = countLeavingOpenTrip(deps.db, currentHousehold(), ids);
      for (const id of ids) {
        removeItem(deps.db, deps.clock, id);
        dropFromOpenTrip(deps.db, currentHousehold(), id);
      }
      return { removed: ids.length, takenOffTrip };
    });
    return c.json(result);
  });

  /** Take an Item off the List. */
  routes.delete('/list/items/:id', (c) => {
    try {
      const id = ownItemId(c.req.param('id'));
      recorded(c, 'remove', () => {
        removeItem(deps.db, deps.clock, id);
        dropFromOpenTrip(deps.db, currentHousehold(), id);
      });
      return c.body(null, 204);
    } catch (error) {
      return errorResponse(error);
    }
  });

  return routes;
}

/** Candidates with their running Offers, and their Listings'. */
function withOffers(deps: AppDeps, candidates: readonly Candidate[]) {
  const offerOf = listingOfferLookup(deps.db, deps.clock.now());
  return candidates.map((candidate) => ({
    ...candidate,
    offer: offerOf(candidate),
    listings: candidate.listings.map((listing) => ({ ...listing, offer: offerOf(listing) })),
  }));
}

/**
 * The List as the List page shows it: each Item with its Products' running Offers, and an Item not on
 * the Trip with its `comparison` (best option, cheaper Store, Suggestions), as Validation would make them.
 */
function listView(deps: AppDeps) {
  const offerOf = listingOfferLookup(deps.db, deps.clock.now());
  // Each Product an Item names carries its Listing's best running Offer for the Item's quantity.
  const withOffer = (ref: ProductRef, quantity: number) => ({ ...ref, offer: offerOf({ id: ref.listingId, priceCents: ref.priceCents }, quantity) });
  // An Item not on the Trip also carries its best option and Suggestions, as Validation would make them.
  const household = currentHousehold();
  const comparisons = listComparisons(deps.db, household, deps.clock.now());
  const unused = itemsOnlyAtUnusedStore(deps.db, household);
  const withdrawn = withdrawnStores(deps.db);
  return listItems(deps.db, household).map((item) => {
    const comparison = comparisons.get(item.id) ?? null;
    // "Only at Dirk, which you don't use": the Item stays, Picked, but no Store in use sells it.
    const onlyAt = unused.get(item.id);
    const onlyAtUnusedStore = onlyAt ? { ...onlyAt, ...(withdrawn.includes(onlyAt.code) ? { withdrawn: true } : {}) } : null;
    return item.kind === 'store_brand'
      ? { ...item, listing: withOffer(item.listing, item.quantity), comparison, onlyAtUnusedStore }
      : {
          ...item,
          product: withOffer(item.product, item.quantity),
          fallback: item.fallback && withOffer(item.fallback, item.quantity),
          comparison,
          onlyAtUnusedStore,
        };
  });
}

class BadRequestError extends Error {}

function errorResponse(error: unknown): Response {
  if (error instanceof UnknownItemError) return Response.json({ error: error.message }, { status: 404 });
  if (error instanceof ItemOnTripError || error instanceof SuggestionNoLongerHoldsError || error instanceof PriceCheckRunningError) return Response.json({ error: error.message }, { status: 409 });
  if (error instanceof UnknownProductError || error instanceof InvalidItemError || error instanceof BadRequestError) {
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

function parseFallbackListingId(value: unknown): number | null {
  if (value === null || Number.isInteger(value)) return value as number | null;
  throw new BadRequestError('fallbackListingId must be an integer, or null to clear the fallback Product');
}

function parseKind(value: unknown): ItemKind | undefined {
  if (value === undefined || value === 'product' || value === 'store_brand') return value;
  throw new BadRequestError("kind must be 'product' or 'store_brand'");
}

function itemId(param: string): number {
  const id = Number(param);
  if (!Number.isInteger(id)) throw new UnknownItemError(`No Item ${param} on the List`);
  return id;
}
