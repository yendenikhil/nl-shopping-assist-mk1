/**
 * The comparison engine: turns the List's Items, with their candidate Listings, into ranked
 * options per Item and a Store assignment for the Trip. Deterministic and free of I/O: callers
 * load everything it needs (src/features/trips/trips.ts) and pass it in, so the same input always
 * gives the same plan. Tested through the API, not as its own seam (spec, Testing Decisions).
 *
 * Three stages, each replaceable on its own:
 *   1. compareItem   per Item: candidate Listings → options ranked best first.
 *   2. assignStores  whole Trip: ranked options → one assignment per Item.
 *   3. suggest       per assignment: suggestions that would save money (suggestions.ts).
 *
 * Where later tickets slot in:
 *   - #18 Store assignment rules (done): `PlanInput.rules` carries the move threshold and the
 *     Store cap from the settings; `assignStores` applies them over the whole Trip.
 *   - #19 rejections and Store exclusions (done): `PlanInput.excludedStores` and
 *     `EngineItem.rejectedListingIds`; `compareItem` drops those options before ranking, so the
 *     next best option simply moves to the front.
 *   - #20 Upsize suggestions (done): the `suggest` stage, from `EngineItem.otherPackSizeListings`.
 *   - #23 multi-buy Offer suggestions (done): the `multibuy` kind in suggestions.ts. The
 *     `suggest` stage replans the Trip at the larger quantity, so it only proposes what
 *     accepting it would give.
 *   - #22 Offers (done): `PlanInput.offers` holds the running Offers by Listing id; `rank` picks
 *     each Listing's best Offer for the quantity and prices the option with it.
 */
import type { Listing } from '../catalogue/listings.ts';
import { STORE_CODES, type StoreCode } from '../../stores.ts';
import type { Offer } from '../offers/offers.ts';
import { bestOffer, effectivePriceCents } from './effective-price.ts';
import { type Suggestion, suggestionsFor } from './suggestions.ts';

export interface EngineItem {
  itemId: number;
  /** 'product' is compared across Stores; 'store_brand' goes straight to its own Store. */
  kind: 'product' | 'store_brand';
  quantity: number;
  /** The chosen Product's Listings, one per Store that sells it now. Empty when none does. */
  productListings: readonly Listing[];
  /** The fallback Product's Listings; empty when the Item has no fallback Product (#13). */
  fallbackListings: readonly Listing[];
  /** Listings the shopper rejected for this Item on this Trip: never offered for it. */
  rejectedListingIds?: readonly number[];
  /** Listings of the same good in other Pack sizes (other Products, same `good_key`), for Upsize suggestions. */
  otherPackSizeListings?: readonly Listing[];
  /** Ids of the suggestions the shopper rejected for this Item: never suggested again. */
  rejectedSuggestions?: ReadonlySet<string>;
  /**
   * The Stores that sell the Item but that the Household does not use (ADR-0014). Their Listings
   * are not among the above, so they never compete; this only says why an Item has no options.
   */
  soldAtUnusedStores?: readonly StoreCode[];
}

/** The Store assignment rules, from the settings (#18). */
export interface StoreRules {
  /** An Item only moves off the Trip's Stores when that saves at least this much. */
  moveThresholdCents: number;
  /** The most Stores a Trip may use, Stores forced by Store brand items included. */
  storeCap: number;
}

export interface PlanInput {
  items: readonly EngineItem[];
  rules: StoreRules;
  /** Stores the shopper excluded for this Trip: no Item is bought there. */
  excludedStores?: readonly StoreCode[];
  /** Offers running today, by Listing id (#22). */
  offers?: ReadonlyMap<number, readonly Offer[]>;
  /** An already confirmed Trip being extended (#34): its Stores and main Store stand, and `items` are only the Items to add. */
  established?: EstablishedTrip;
}

/** The Stores of a Trip that already exists, and its main Store. */
export interface EstablishedTrip {
  stores: readonly StoreCode[];
  main: StoreCode;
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
  /** Why there are no options, when there are none (see `NotMatchedReason`). */
  unavailable: Unavailable;
}

/**
 * Why an Item is not matched:
 *   - 'no_listing'      no Store sells it now (or its Product and fallback are both gone);
 *   - 'unused_store'    only Stores the Household does not use sell it;
 *   - 'excluded_store'  every Store that sells it is excluded for this Trip;
 *   - 'rejected'        every option was rejected for this Trip;
 *   - 'store_cap'       a Store that sells it is not one of the Trip's Stores, and the Trip is at the Store cap.
 */
export type NotMatchedReason = 'no_listing' | 'unused_store' | 'excluded_store' | 'rejected' | 'store_cap';

/** Why a compared Item has no options, and the Stores that do sell it despite that. */
export interface Unavailable {
  reason: Exclude<NotMatchedReason, 'store_cap'>;
  soldAt: StoreCode[];
}

/**
 * Why an Item went to its Store:
 *   - 'cheapest'        its best option overall, at the main Store;
 *   - 'store_brand'     a Store brand item, bought at its own Store;
 *   - 'move_threshold'  kept at the main Store: a cheaper Trip Store saves less than the move threshold;
 *   - 'store_cap'       kept at the main Store: a cheaper Store saves more, but the Trip already uses the Store cap;
 *   - 'not_at_main_store'  at another Trip Store because the main Store does not sell it;
 *   - 'cheaper_elsewhere'  at another Trip Store because that saves at least the move threshold.
 */
export type AssignmentReason =
  | 'cheapest'
  | 'store_brand'
  | 'move_threshold'
  | 'store_cap'
  | 'not_at_main_store'
  | 'cheaper_elsewhere';

export type Assignment =
  | {
      itemId: number;
      status: 'assigned';
      option: Option;
      reason: AssignmentReason;
      options: Option[];
      /** Ways to save on this Item; filled by the `suggest` stage. */
      suggestions: Suggestion[];
    }
  | { itemId: number; status: 'not_matched'; reason: NotMatchedReason; soldAt: StoreCode[] };

export interface TripPlan {
  /** One per Item, in input order. */
  assignments: Assignment[];
}

export function planTrip(input: PlanInput): TripPlan {
  const excludedStores = input.excludedStores ?? [];
  const offers = input.offers ?? new Map();
  const compare = (item: EngineItem) => compareItem(item, excludedStores, offers);
  const comparisons = input.items.map(compare);
  const plan = assignStores(comparisons, input.rules, input.established);

  /** The option the Item at `index` would be assigned if the Trip bought `quantity` of it. */
  const atQuantity = (index: number, quantity: number): Option | undefined => {
    const changed = comparisons.with(index, compare({ ...input.items[index]!, quantity }));
    const assignment = assignStores(changed, input.rules, input.established).assignments[index]!;
    return assignment.status === 'assigned' ? assignment.option : undefined;
  };

  /**
   * The option the Item would be assigned if its Product were swapped for the one with these
   * Listings (an accepted Upsize suggestion). Replans the whole Trip with the Trip's exclusions,
   * rejections and Store cap, so it never proposes a Store the Trip cannot use, and gives up when
   * the swap would leave another Item that is bought now unbuyable.
   */
  const atProduct = (index: number, listings: readonly Listing[]): Option | undefined => {
    const changed = comparisons.with(index, compare({ ...input.items[index]!, productListings: listings }));
    const replanned = assignStores(changed, input.rules, input.established).assignments;
    const strands = replanned.some(
      (a, i) => i !== index && a.status === 'not_matched' && plan.assignments[i]!.status === 'assigned',
    );
    const assignment = replanned[index]!;
    return !strands && assignment.status === 'assigned' && assignment.option.product === 'chosen'
      ? assignment.option
      : undefined;
  };

  // Stage 3: each assigned Item's suggestions.
  return {
    assignments: plan.assignments.map((assignment, index) =>
      assignment.status === 'assigned'
        ? {
            ...assignment,
            suggestions: suggestionsFor(
              input.items[index]!,
              assignment.option,
              offers,
              (quantity) => atQuantity(index, quantity),
              (listings) => atProduct(index, listings),
            ),
          }
        : assignment,
    ),
  };
}

/**
 * Ranks an Item's options. Rejected Listings and Listings at excluded Stores are dropped first,
 * so the next best option moves up (to the fallback Product once every chosen one is gone).
 */
export function compareItem(
  item: EngineItem,
  excludedStores: readonly StoreCode[] = [],
  offers: ReadonlyMap<number, readonly Offer[]> = new Map(),
): ItemComparison {
  const rejected = item.rejectedListingIds ?? [];
  const allowed = (listing: Listing) =>
    !rejected.includes(listing.id) && !excludedStores.includes(listing.store.code);
  const all = [...item.productListings, ...item.fallbackListings];
  const excluded = all.filter((l) => !rejected.includes(l.id) && excludedStores.includes(l.store.code));
  const rejectedHere = all.filter((l) => rejected.includes(l.id));
  const unavailable: Unavailable = excluded.length
    ? { reason: 'excluded_store', soldAt: storesOf(excluded) }
    : rejectedHere.length
      ? { reason: 'rejected', soldAt: storesOf(rejectedHere) }
      : item.soldAtUnusedStores?.length
        ? { reason: 'unused_store', soldAt: [...item.soldAtUnusedStores] }
        : { reason: 'no_listing', soldAt: [] };
  return {
    item,
    options: [
      ...rank(item, item.productListings.filter(allowed), 'chosen', offers),
      ...rank(item, item.fallbackListings.filter(allowed), 'fallback', offers),
    ],
    unavailable,
  };
}

/** The distinct Stores of these Listings, in Store order. */
function storesOf(listings: readonly Listing[]): StoreCode[] {
  return STORE_CODES.filter((code) => listings.some((l) => l.store.code === code));
}

/**
 * Picks the Trip's Stores, then assigns each Item within them (#18).
 *
 * 1. Stores forced by Store brand items are in the Trip first, in List order (the order the Items
 *    were added), and count toward the Store cap. A Store brand item whose Store no longer fits
 *    under the cap is not matched (reason 'store_cap'): the cap is never exceeded.
 * 2. While the Trip has fewer Stores than the cap, the Store that adds the most value joins it:
 *    first the one that lets the most still-unbuyable Items be bought, then the one with the
 *    largest total saving, counting only Items whose saving there is at least the move threshold.
 *    With no Stores yet, that is the Store that sells the most Items, then the cheapest for them:
 *    the Trip's main Store. A Store that adds nothing does not join.
 * 3. The Trip has a main Store: the Trip's first Store (of the Store brand items' Stores, the one
 *    selling the most Items). Each Item stays at the main Store unless another Trip Store saves at
 *    least the move threshold for its quantity; an Item the main Store does not sell goes to its
 *    best option at the other Trip Stores, whatever the saving.
 * An Item no Trip Store sells is not matched, even when a Store beyond the cap sells it.
 * With an `established` Trip (#34) its Stores and main Store are the starting point instead of an empty Trip.
 */
export function assignStores(
  comparisons: readonly ItemComparison[],
  rules: StoreRules,
  established?: EstablishedTrip,
): TripPlan {
  const tripStores = new Set<StoreCode>(established?.stores);
  for (const { item, options } of comparisons) {
    const store = item.kind === 'store_brand' ? options[0]?.listing.store.code : undefined;
    if (store && tripStores.size < rules.storeCap) tripStores.add(store);
  }
  let main = established?.main ?? (tripStores.size > 0 ? mainStore(comparisons, tripStores) : undefined);

  while (tripStores.size < rules.storeCap) {
    const next = mostValuableStore(comparisons, tripStores, main, rules);
    if (!next) break;
    tripStores.add(next);
    main ??= next;
  }

  return {
    assignments: comparisons.map(({ item, options, unavailable }): Assignment => {
      const option = pickOption(options, tripStores, main, rules);
      if (!option) {
        return options.length > 0
          ? { itemId: item.itemId, status: 'not_matched', reason: 'store_cap', soldAt: storesOf(options.map((o) => o.listing)) }
          : { itemId: item.itemId, status: 'not_matched', ...unavailable };
      }
      return {
        itemId: item.itemId,
        status: 'assigned',
        option,
        reason: reasonFor(item, option, options, main, rules),
        options,
        suggestions: [],
      };
    }),
  };
}

/** The Store worth adding to the Trip next, or undefined when no Store adds anything. */
function mostValuableStore(
  comparisons: readonly ItemComparison[],
  tripStores: ReadonlySet<StoreCode>,
  main: StoreCode | undefined,
  rules: StoreRules,
): StoreCode | undefined {
  let best: { store: StoreCode; newlyBuyable: number; savingCents: number; newCostCents: number } | undefined;
  for (const store of STORE_CODES) {
    if (tripStores.has(store)) continue;
    const withStore = new Set([...tripStores, store]);
    let newlyBuyable = 0;
    let savingCents = 0;
    let newCostCents = 0;
    for (const { options } of comparisons) {
      const now = pickOption(options, tripStores, main, rules);
      const then = pickOption(options, withStore, main ?? store, rules);
      if (!then || then.listing.store.code !== store) continue;
      if (!now) {
        newlyBuyable += 1;
        newCostCents += then.effectivePriceCents;
        continue;
      }
      const saving = now.effectivePriceCents - then.effectivePriceCents;
      if (saving > 0 && saving >= rules.moveThresholdCents) savingCents += saving;
    }
    if (newlyBuyable === 0 && savingCents === 0) continue;
    const better =
      !best ||
      newlyBuyable > best.newlyBuyable ||
      (newlyBuyable === best.newlyBuyable &&
        (savingCents > best.savingCents || (savingCents === best.savingCents && newCostCents < best.newCostCents)));
    if (better) best = { store, newlyBuyable, savingCents, newCostCents };
  }
  return best?.store;
}

/** The best ranked option at one of these Stores. */
function bestAt(options: readonly Option[], stores: ReadonlySet<StoreCode>): Option | undefined {
  return options.find((option) => stores.has(option.listing.store.code));
}

/** The main Store among the Stores forced into the Trip: the one selling the most Items, then the cheapest for them. */
function mainStore(comparisons: readonly ItemComparison[], stores: ReadonlySet<StoreCode>): StoreCode {
  const scored = STORE_CODES.filter((store) => stores.has(store)).map((store) => {
    const prices = comparisons.flatMap(({ options }) => {
      const here = options.find((o) => o.listing.store.code === store);
      return here ? [here.effectivePriceCents] : [];
    });
    return { store, count: prices.length, costCents: prices.reduce((sum, p) => sum + p, 0) };
  });
  scored.sort((a, b) => b.count - a.count || a.costCents - b.costCents);
  return scored[0]!.store;
}

/**
 * The option an Item is assigned within the Trip's Stores: its option at the main Store, unless
 * another Trip Store saves at least the move threshold (an Item the main Store does not sell takes
 * its best option at the other Stores). A cheaper fallback Product never beats the chosen Product.
 */
function pickOption(
  options: readonly Option[],
  stores: ReadonlySet<StoreCode>,
  main: StoreCode | undefined,
  rules: StoreRules,
): Option | undefined {
  const cheapest = bestAt(options, stores);
  const atMain = options.find((o) => o.listing.store.code === main);
  if (!cheapest || !atMain || atMain.product !== cheapest.product) return cheapest;
  const saving = atMain.effectivePriceCents - cheapest.effectivePriceCents;
  return saving > 0 && saving >= rules.moveThresholdCents ? cheapest : atMain;
}

function reasonFor(
  item: EngineItem,
  option: Option,
  options: readonly Option[],
  main: StoreCode | undefined,
  rules: StoreRules,
): AssignmentReason {
  if (item.kind === 'store_brand') return 'store_brand';
  if (option.listing.store.code !== main) {
    return options.some((o) => o.listing.store.code === main) ? 'cheaper_elsewhere' : 'not_at_main_store';
  }
  const [cheapest] = options;
  if (!cheapest || cheapest === option) return 'cheapest';
  const saving = option.effectivePriceCents - cheapest.effectivePriceCents;
  return saving < rules.moveThresholdCents ? 'move_threshold' : 'store_cap';
}

/** Each Listing becomes an option priced with its best running Offer for the quantity. */
function rank(
  item: EngineItem,
  listings: readonly Listing[],
  product: Option['product'],
  offers: ReadonlyMap<number, readonly Offer[]>,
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
