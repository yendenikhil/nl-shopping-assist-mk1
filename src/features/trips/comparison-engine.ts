/**
 * The comparison engine: turns the List's Items, with their candidate Listings, into ranked
 * options per Item and a Store assignment for the Trip. Deterministic and free of I/O: callers
 * load everything it needs (src/features/trips/trips.ts) and pass it in, so the same input always
 * gives the same plan. Tested through the API, not as its own seam (spec, Testing Decisions).
 *
 * Two stages, each replaceable on its own:
 *   1. compareItem   per Item: candidate Listings → options ranked best first.
 *   2. assignStores  whole Trip: ranked options → one assignment per Item.
 *
 * Where later tickets slot in:
 *   - #18 Store assignment rules: `assignStores` gets `rules` (move threshold, Store cap) on
 *     `PlanInput`; it already sees every Item at once, which the cap needs.
 *   - #19 rejections and Store exclusions: `PlanInput` gets `excludedStores` and per-Item
 *     rejected Listing ids; `rank` drops them before sorting, so the next best option
 *     simply moves to the front.
 *   - #20/#23 suggestions: a third stage over the ranked options, adding `suggestions` to an
 *     assignment. Larger Pack sizes arrive as extra candidate Listings on `EngineItem`.
 *   - #21 hand-entered prices: arrive as ordinary candidate Listings (with a staleness flag).
 *   - #22 Offers (done): `PlanInput.offers` holds the running Offers by Listing id; `rank` picks
 *     each Listing's best Offer for the quantity and prices the option with it.
 */
import type { Listing } from '../catalogue/listings.ts';
import { STORE_CODES } from '../../stores.ts';
import type { Offer } from '../offers/offers.ts';
import { bestOffer, effectivePriceCents } from './effective-price.ts';

export interface EngineItem {
  itemId: number;
  /** 'product' is compared across Stores; 'store_brand' goes straight to its own Store. */
  kind: 'product' | 'store_brand';
  quantity: number;
  /** The chosen Product's Listings, one per Store that sells it now. Empty when none does. */
  productListings: readonly Listing[];
  /** The fallback Product's Listings; empty when the Item has no fallback Product (#13). */
  fallbackListings: readonly Listing[];
}

export interface PlanInput {
  items: readonly EngineItem[];
  /** Offers running today, by Listing id. */
  offers: ReadonlyMap<number, readonly Offer[]>;
}

/** One way to buy an Item: a Listing at one Store, with its Effective price for the quantity. */
export interface Option {
  listing: Listing;
  /** Which of the Item's Products this buys: the chosen one, or its fallback. */
  product: 'chosen' | 'fallback';
  /** The Offer the Effective price includes, or null. */
  offer: Offer | null;
  effectivePriceCents: number;
}

export interface ItemComparison {
  item: EngineItem;
  /** Best first. The chosen Product's options all rank before the fallback Product's. */
  options: Option[];
}

/** Why an Item went to its Store. #18 adds reasons such as staying at a main Store. */
export type AssignmentReason = 'cheapest' | 'store_brand';

export type Assignment =
  | { itemId: number; status: 'assigned'; option: Option; reason: AssignmentReason; options: Option[] }
  | { itemId: number; status: 'not_matched' };

export interface TripPlan {
  /** One per Item, in input order. */
  assignments: Assignment[];
}

export function planTrip(input: PlanInput): TripPlan {
  return assignStores(input.items.map((item) => compareItem(item, input.offers)));
}

export function compareItem(item: EngineItem, offers: PlanInput['offers']): ItemComparison {
  return {
    item,
    options: [
      ...rank(item, item.productListings, 'chosen', offers),
      ...rank(item, item.fallbackListings, 'fallback', offers),
    ],
  };
}

/** Each Item takes its best option. #18 replaces this with the threshold- and cap-aware rules. */
export function assignStores(comparisons: readonly ItemComparison[]): TripPlan {
  return {
    assignments: comparisons.map(({ item, options }): Assignment => {
      const [best] = options;
      if (!best) return { itemId: item.itemId, status: 'not_matched' };
      return {
        itemId: item.itemId,
        status: 'assigned',
        option: best,
        reason: item.kind === 'store_brand' ? 'store_brand' : 'cheapest',
        options,
      };
    }),
  };
}

function rank(
  item: EngineItem,
  listings: readonly Listing[],
  product: Option['product'],
  offers: PlanInput['offers'],
): Option[] {
  return listings
    .map((listing) => {
      const offer = bestOffer(listing, item.quantity, offers.get(listing.id) ?? []);
      return { listing, product, offer, effectivePriceCents: effectivePriceCents(listing, item.quantity, offer) };
    })
    .sort(byBestOption);
}

/** Cheapest Effective price first; ties broken by Store order, then Listing id, so plans are stable. */
function byBestOption(a: Option, b: Option): number {
  return (
    a.effectivePriceCents - b.effectivePriceCents ||
    STORE_CODES.indexOf(a.listing.store.code) - STORE_CODES.indexOf(b.listing.store.code) ||
    a.listing.id - b.listing.id
  );
}
