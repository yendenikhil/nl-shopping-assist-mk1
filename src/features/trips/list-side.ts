/**
 * The Trip seen from the List (#66, #68): each Item's best option and Suggestions as Validation
 * would make them, "Take it" and "No thanks" on a Suggestion, and the List's Price check. Built
 * on the same comparison engine and Trip logic as Validation, in `trips.ts`.
 */
import type { Clock } from '../../clock.ts';
import type { Database } from '../../db/database.ts';
import type { AppDeps } from '../../deps.ts';
import { currentHousehold } from '../households/households.ts';
import type { StoreRef } from '../../stores.ts';
import { allStores } from '../catalogue/listings.ts';
import { usualPriceCents } from '../catalogue/price-history.ts';
import { brokenConnectors } from '../connector-status/connector-status.ts';
import { rememberRejectedSuggestion } from '../list/rejected-suggestions.ts';
import { type Change, recordingListChange } from '../list/list-changes.ts';
import { chosenListing, type Item, ItemOnTripError, listItems, UnknownItemError } from '../list/running-list.ts';
import type { Option } from './comparison-engine.ts';
import { recordTripEvent } from './trip-changes.ts';
import { checkPrices, listPriceCheckBudget, type StorePriceCheck } from './price-check.ts';
import {
  getTrip,
  lastKnownPriceDays,
  listingRefsOf,
  oneItemPlanner,
  openTrip,
  type OptionView,
  optionOnTrip,
  planAndFreeze,
  putOnTrip,
  recordAcceptedSuggestion,
  replanTrip,
  toEngineItem,
  type SuggestionView,
  toOptionView,
  toSuggestionView,
  type TripView,
  type UsualPriceOf,
} from './trips.ts';

/**
 * How the List shows an Item that is not on the Trip (#66): its best option and Suggestions, from the
 * same comparison engine Validation uses, at the last known prices.
 */
export interface ListComparisonView {
  /** The option Validation would give the Item now: on an open confirmed Trip, as extending it would assign it. */
  best: OptionView;
  /**
   * While a confirmed Trip is open: the Item's best option at any Store, when that is another Store
   * than `best`'s and cheaper (the "€0,21 less at Dirk" note). Null otherwise.
   */
  cheapest: OptionView | null;
  /** The Item's Suggestions, with the same ids the Trip uses. */
  suggestions: SuggestionView[];
}

/**
 * The List comparison of each compared Item that is not on the open Trip, by Item id. Each Item is
 * planned on its own, as a one-Item Validation would plan it: into a new Trip, or into the open Trip
 * (its excluded Stores, and on a confirmed Trip its Stores and main Store). Store brand items, Items
 * on the Trip and Items no Store sells have none.
 */
export function listComparisons(db: Database, household: number, now: Date): Map<number, ListComparisonView> {
  const plan = oneItemPlanner(db, household, now);
  const confirmedTripOpen = openTrip(db, household)?.status === 'confirmed';
  const usualPriceOf: UsualPriceOf = (listing) => usualPriceCents(db, listing.id, now) ?? listing.priceCents;
  const priceFrom = lastKnownPriceDays(brokenConnectors(db));
  const comparisons = new Map<number, ListComparisonView>();
  for (const item of listItems(db, household)) {
    if (item.onTrip || item.kind !== 'product') continue;
    const assignment = plan(item);
    if (assignment.status !== 'assigned') continue;
    const view = (option: Option) => toOptionView(option, item.quantity, usualPriceOf, priceFrom, now);
    const { option: best } = assignment;
    const [cheapest] = assignment.options;
    const cheaperElsewhere =
      confirmedTripOpen &&
      cheapest !== undefined &&
      cheapest.listing.store.code !== best.listing.store.code &&
      cheapest.effectivePriceCents < best.effectivePriceCents;
    comparisons.set(item.id, {
      best: view(best),
      cheapest: cheaperElsewhere ? view(cheapest) : null,
      suggestions: assignment.suggestions.map((s) => toSuggestionView(s, usualPriceOf, priceFrom, now)),
    });
  }
  return comparisons;
}

/**
 * The Items on the List that only a Store the Household does not use sells (ADR-0014), by Item id,
 * with that Store. They stay on the List, Picked, and Validation adds them to the Trip as not matched.
 */
export function itemsOnlyAtUnusedStore(db: Database, household: number): Map<number, StoreRef> {
  const names = new Map(allStores(db).map((store) => [store.code, store]));
  const only = new Map<number, StoreRef>();
  for (const item of listItems(db, household)) {
    const { productListings, fallbackListings, soldAtUnusedStores } = toEngineItem(db, item, item.quantity);
    const store = soldAtUnusedStores?.[0] && names.get(soldAtUnusedStores[0]);
    if (productListings.length === 0 && fallbackListings.length === 0 && store) only.set(item.id, store);
  }
  return only;
}

/** The Suggestion is not (or no longer) made for the Item on the List: its Offer ended, or the prices moved. */
export class SuggestionNoLongerHoldsError extends Error {}

/** What taking a Suggestion on the List did. */
export interface TakenSuggestionView {
  /** The Store the Item is bought at on the Trip now. */
  store: StoreRef;
  /** Taking it added a Store list to the confirmed Trip. */
  newStoreList: boolean;
  /** Whether it had to start a draft Trip. */
  startedTrip: boolean;
  trip: TripView;
}

/**
 * "Take it" on the List (#66): validates that one Item with one of its Suggestions accepted. A Price
 * check of its prices comes first (best effort), as in Validation; then the Item goes onto the open
 * Trip, or a new draft when none is open, and is unpicked; other Picked Items stay Picked. On a
 * confirmed Trip the Item is planned as extending it would, with the Suggestion accepted, so it goes
 * to the Suggestion's Store even when that adds a Store list. A Suggestion the List no longer makes
 * is refused, and nothing changes on the List or the Trip.
 *
 * The prices that Price check fetched stay saved even when the Suggestion is refused: they are the
 * Stores' current prices, like any other Price check's, and they are why it no longer holds.
 */
export async function takeSuggestion(deps: AppDeps, itemId: number, suggestionId: string, onRecorded: (entry: number) => void = () => {}): Promise<TakenSuggestionView> {
  const { db, clock } = deps;
  const household = currentHousehold();
  const item = listItemToCompare(db, household, itemId);
  await checkPrices(deps, listingRefsOf(db, [item]));
  listSuggestion(db, household, itemId, suggestionId, clock.now());

  const open = openTrip(db, household);
  const confirmed = open?.status === 'confirmed';
  const storesBefore = new Set(open && confirmed ? getTrip(db, open.id, clock.now()).storeLists.map((list) => list.store.code) : []);
  // The change and its Activity entry (ADR-0016) land together; undoing it takes the Item off the Trip again.
  let onTrip: Change[] = [];
  const { result, entry } = recordingListChange(
    db,
    clock,
    'take-suggestion',
    () => {
      const id = putOnTrip(db, household, clock.now(), open?.id, [item]);
      const taken = acceptOnTrip(db, id, confirmed, itemId, suggestionId, clock.now());
      if (!taken) throw new SuggestionNoLongerHoldsError(`The suggestion ${suggestionId} no longer holds on the Trip`);
      onTrip = [{ type: 'on-trip', itemId, name: chosenListing(item).name, tripId: id, before: false, after: true }];
      return { tripId: id, store: taken.store };
    },
    () => onTrip,
  );
  if (entry !== undefined) onRecorded(entry);
  const { tripId, store } = result;

  const trip = getTrip(db, tripId, clock.now());
  return { store, newStoreList: confirmed && !storesBefore.has(store.code), startedTrip: open === undefined, trip };
}

/**
 * Accepts the Suggestion for the Item just put on the Trip, and returns the option the Item is bought
 * as, or undefined when the Suggestion does not hold there. A draft plans its Items together, so the
 * draft must still be making it; a confirmed Trip plans the Item with it accepted, and it holds when
 * the Item is bought.
 */
function acceptOnTrip(
  db: Database,
  tripId: number,
  confirmed: boolean,
  itemId: number,
  suggestionId: string,
  now: Date,
): OptionView | undefined {
  if (!confirmed) {
    const onDraft = getTrip(db, tripId, now).items.find((i) => i.itemId === itemId);
    if (!onDraft?.suggestions.some((s) => s.id === suggestionId)) return undefined;
  }
  recordAcceptedSuggestion(db, tripId, itemId, suggestionId);
  return confirmed ? planAndFreeze(db, tripId, new Set([itemId]), now)[0]?.best : optionOnTrip(getTrip(db, tripId, now), itemId);
}

/** "No thanks" on the List: the Trip's lasting rejection of a Suggestion the List makes for the Item. */
export function rejectListSuggestion(db: Database, household: number, clock: Clock, itemId: number, suggestionId: string): void {
  listItemToCompare(db, household, itemId);
  listSuggestion(db, household, itemId, suggestionId, clock.now());
  rememberRejectedSuggestion(db, clock, itemId, suggestionId);
}

/** An Item on the List and not on the Trip: the List compares it. */
function listItemToCompare(db: Database, household: number, itemId: number): Item {
  const item = listItems(db, household).find((i) => i.id === itemId);
  if (!item) throw new UnknownItemError(`No Item ${itemId} on the List`);
  if (item.onTrip) throw new ItemOnTripError(`Item ${itemId} is on the Trip: take its Suggestions there`);
  return item;
}

/** The List's Suggestion for the Item, or a refusal when the List is not making it now. */
function listSuggestion(db: Database, household: number, itemId: number, suggestionId: string, now: Date): SuggestionView {
  const suggestion = listComparisons(db, household, now).get(itemId)?.suggestions.find((s) => s.id === suggestionId);
  if (!suggestion) throw new SuggestionNoLongerHoldsError(`The suggestion ${suggestionId} no longer holds for Item ${itemId}`);
  return suggestion;
}

/** What the List's Price check did (#68). */
export interface ListPriceCheckView {
  /** When it ran (ISO 8601). */
  checkedAt: string;
  /** The open Trip and how many of its Items changed (moved Store or changed Effective price); null with no Trip open. */
  trip: { id: number; changedItems: number } | null;
  /** For each Store with a Connector, how many Listings were checked and how many keep their last known prices. */
  stores: StorePriceCheck[];
}

/**
 * "Check prices" on the List (#68): a Price check of every Item's Listings, Picked or not, on the
 * Trip or not, with the List's growing time budget. Picked Items and Items on the Trip go first, so
 * they are the most current when a Store runs out of time; the other Pack sizes Upsize suggestions
 * compare with go last, and the least recently checked go first within each (see `listingRefsOf`). Then the open Trip is replanned from those prices.
 */
export async function checkListPrices(deps: AppDeps): Promise<ListPriceCheckView> {
  const { db, clock } = deps;
  const household = currentHousehold();
  const items = listItems(db, household);
  const first = items.filter((item) => item.picked || item.onTrip);
  const rest = items.filter((item) => !item.picked && !item.onTrip);
  const open = openTrip(db, household);
  const before = open && getTrip(db, open.id, clock.now());
  const stores = await checkPrices(deps, listingRefsOf(db, first, rest), { budget: listPriceCheckBudget });

  let trip: ListPriceCheckView['trip'] = null;
  if (open && before) {
    // A draft is planned from the new prices as it is shown; a confirmed Trip is replanned now.
    const after = open.status === 'confirmed' ? replanTrip(db, clock.now(), open.id, { repriceAll: true }) : getTrip(db, open.id, clock.now());
    trip = { id: open.id, changedItems: changedItems(before, after) };
  }
  recordTripEvent(db, clock, 'prices_checked', 'checked prices');
  return { checkedAt: clock.now().toISOString(), trip, stores };
}

/** How many Items on the Trip moved Store, changed Effective price, or became (or stopped being) not matched. */
function changedItems(before: TripView, after: TripView): number {
  const ids = new Set([before, after].flatMap((trip) => [...trip.items, ...trip.notMatched].map((item) => item.itemId)));
  return [...ids].filter((id) => !sameOption(optionOnTrip(before, id), optionOnTrip(after, id))).length;
}

/** Two options are the same for the shopper when they are at the same Store for the same Effective price (or both not matched). */
function sameOption(a: OptionView | undefined, b: OptionView | undefined): boolean {
  return a?.store.code === b?.store.code && a?.effectivePriceCents === b?.effectivePriceCents;
}
