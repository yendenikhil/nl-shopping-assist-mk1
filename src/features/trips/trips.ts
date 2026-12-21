/**
 * Trips (GLOSSARY: Trip, Validation, Store list). Validating the List snapshots its Items into a
 * draft Trip. While draft, the Trip's plan is recomputed by the comparison engine from current
 * prices every time it is shown, so Trip-scoped choices (#19, #20) only have to be stored as
 * inputs. Confirming freezes each Item's assignment, and the Store lists are read from that.
 */
import type { Clock } from '../../clock.ts';
import { transaction, type Database } from '../../db/database.ts';
import type { AppDeps } from '../../deps.ts';
import { currentHousehold, currentMember } from '../households/households.ts';
import { memberLabel } from '../activity/activity.ts';
import type { ListingRef } from '../../price-sources/price-source.ts';
import { byStoreOrder, isStoreCode, STORE_CODES, type StoreCode } from '../../stores.ts';
import { listingsOfProduct, otherPackSizeListings, productListingsAtAnyStore } from '../catalogue/products.ts';
import { isOlderThanStaleLimit } from '../catalogue/stale-price.ts';
import { allStores, findListingById, type Listing } from '../catalogue/listings.ts';
import { householdDay, usualPriceCents } from '../catalogue/price-history.ts';
import { type BrokenConnector, brokenConnectors } from '../connector-status/connector-status.ts';
import { unitPrice, type PackSize, type UnitPrice } from '../catalogue/pack-size.ts';
import { rejectedSuggestions, rememberRejectedSuggestion } from '../list/rejected-suggestions.ts';
import { chosenListing, findItem, type Item, listItems, setPicked } from '../list/running-list.ts';
import { type Offer, runningOffersByListing } from '../offers/offers.ts';
import { getSettings } from '../settings/settings.ts';
import { storesInUse } from '../stores/chosen-stores.ts';
import {
  type Assignment,
  type AssignmentReason,
  type EngineItem,
  type EstablishedTrip,
  type NotMatchedReason,
  type Option,
  planTrip,
} from './comparison-engine.ts';
import { checkPrices, type StorePriceCheck } from './price-check.ts';
import { openTripId } from './open-trip.ts';
import { recordTripChange, recordTripEvent, tripItemSubject } from './trip-changes.ts';
import { type PriceStatus, priceStatus } from './price-status.ts';
import { multibuyQuantity, type Suggestion, type SuggestionKind, upsizedProductId } from './suggestions.ts';
import { refusalNamingMember } from './refusal.ts';

/** 'draft' while validated, 'confirmed' once it has Store lists, 'closed' after shopping (#17). */
export type TripStatus = 'draft' | 'confirmed' | 'closed';

/** An option as the API shows it: a Listing at one Store and what the Item's quantity costs there. */
export interface OptionView {
  listingId: number;
  store: { code: StoreCode; name: string };
  name: string;
  packSize: PackSize | null;
  unitPrice: UnitPrice | null;
  comparable: boolean;
  priceCents: number;
  effectivePriceCents: number;
  /** Which of the Item's Products this buys: the chosen one, or its fallback. */
  product: 'chosen' | 'fallback';
  /** The Offer included in the Effective price, or null (#22). */
  offer: OfferView | null;
  url: string;
  /** When the Listing's price was last known to be current (ISO 8601). */
  priceAt: string;
  /** That is more than 14 days ago. The price is still compared, but shown as stale. */
  stale: boolean;
  /**
   * Set when the Store's Connector is broken, so this is the last known price: the day it is
   * from (YYYY-MM-DD), shown as "price from <date>". Null otherwise.
   */
  priceFrom: string | null;
  /** Whether one item at this quantity costs what it normally does, judged against Price history (#29). */
  priceStatus: PriceStatus;
  /** The Listing's Usual price for one item (the shelf price while there is no earlier history). */
  usualPriceCents: number;
}

/** The day a Listing's price is from, when it is a last known price. */
type PriceFrom = (listing: Listing) => string | null;

/** An Offer as Validation shows it. */
export type OfferView = Omit<Offer, 'listingId'>;

export interface TripItemView {
  itemId: number;
  name: string;
  quantity: number;
  /** The option the Item is assigned to. */
  best: OptionView;
  /** Why it went to that Store. */
  reason: AssignmentReason;
  /** Every option, best first (just the frozen one once the Trip is confirmed). */
  options: OptionView[];
  /** Ways to save on this Item, to accept or reject (none once the Trip is confirmed). */
  suggestions: SuggestionView[];
  /** Ids of the suggestions accepted for this Trip; `best` already reflects them. */
  acceptedSuggestions: string[];
}

/** A suggestion as the API shows it, e.g. an Upsize suggestion to a larger Pack size. */
export interface SuggestionView {
  /** Stable id, e.g. `upsize-42`: accept or reject it by this id. */
  id: string;
  kind: SuggestionKind;
  /** The option the Item would take instead of `best`. */
  option: OptionView;
  /** How many the Item would buy: its own quantity, or more for a multi-buy Offer. */
  quantity: number;
  savingsCents: number;
}

/** An Item the Trip cannot buy: the shopper is told why, and can pick a substitute. */
export interface NotMatchedView {
  itemId: number;
  name: string;
  quantity: number;
  /**
   * Why: no Store sells it now (`no_listing`), only Stores the Household does not use sell it
   * (`unused_store`), the Stores that sell it are excluded for this Trip
   * (`excluded_store`), every option was rejected (`rejected`), or the Stores that sell it do not
   * fit under the Store cap (`store_cap`: raise the cap to buy it).
   */
  reason: NotMatchedReason;
  /** The Stores that sell it but cannot be used (empty for `no_listing`). */
  soldAt: Array<{ code: StoreCode; name: string }>;
}

export interface StoreListItemView {
  itemId: number;
  name: string;
  quantity: number;
  option: OptionView;
  /** Ticked off in the shop. */
  ticked: boolean;
  /** When it was ticked (ISO 8601); null while unticked. */
  tickedAt: string | null;
  /** The Member who ticked it ("Anna (removed)" for one who has gone); null while unticked. */
  tickedBy: string | null;
}

export interface StoreListView {
  store: { code: StoreCode; name: string };
  items: StoreListItemView[];
  totalCents: number;
}

export interface TripView {
  id: number;
  status: TripStatus;
  createdAt: string;
  confirmedAt: string | null;
  /** When the Trip was closed after shopping (ISO 8601); null until then. */
  closedAt: string | null;
  /** The Member who confirmed the Trip; null while it is a draft. */
  confirmedBy: string | null;
  /** The Member who closed the Trip; null until then. */
  closedBy: string | null;
  items: TripItemView[];
  notMatched: NotMatchedView[];
  /** One per Store with something to buy there. Empty until the Trip is confirmed. */
  storeLists: StoreListView[];
  totalCents: number;
  /** Options the shopper rejected on this Trip, per Item (#19). */
  rejectedOptions: RejectedOptionView[];
  /** Stores the shopper excluded for this Trip (#19), in Store order. */
  excludedStores: Array<{ code: StoreCode; name: string }>;
  /** Stores showing "Connector broken" now. */
  brokenConnectors: BrokenConnector[];
}

export interface RejectedOptionView {
  itemId: number;
  listingId: number;
  store: { code: StoreCode; name: string };
  name: string;
}

export class EmptyListError extends Error {}
/** Validation was asked for while no Item on the List is Picked. */
export class NothingPickedError extends Error {}
export class UnknownTripError extends Error {}
/** The Trip is not in the state the request needs (e.g. ticking a draft or a closed Trip). */
export class TripNotConfirmedError extends Error {}
export class TripNotDraftError extends Error {}
/** The Item is not on the Trip. */
export class UnknownTripItemError extends Error {}
/** A rejection or exclusion that makes no sense for this Trip, e.g. a Listing that is not an option. */
export class InvalidTripChoiceError extends Error {}
/** The suggestion is not being made for this Item on this Trip. */
export class UnknownSuggestionError extends Error {}

/** The List's Picked Items, which Validation takes onto the Trip; throws when there are none. */
export function pickedItems(db: Database, household: number): Item[] {
  const items = listItems(db, household);
  if (items.length === 0) throw new EmptyListError('The List is empty');
  const picked = items.filter((item) => item.picked);
  if (picked.length === 0) throw new NothingPickedError('Nothing is picked: pick the Items to validate on the List');
  return picked;
}

/**
 * Validation: a Price check of the Picked Items' prices (best effort), then takes the Picked Items onto the
 * open Trip, and unpicks them. With no Trip open it starts a draft; with an open draft it adds to
 * it; with an open confirmed Trip it adds to that, priced and assigned under the Trip's Stores
 * while ticks and assignments stay as they are. Nothing is asked.
 */
export async function validateList(deps: AppDeps): Promise<TripView> {
  const household = currentHousehold();
  const items = pickedItems(deps.db, household);
  const open = openTrip(deps.db, household);
  const validated = (db: Database, tripId: number) =>
    recordTripEvent(db, deps.clock, 'list_validated', `validated the List (${items.length} ${items.length === 1 ? 'Item' : 'Items'})`, [
      `trip:${tripId}`,
      ...items.flatMap((item) => [`item:${item.id}`, tripItemSubject(tripId, item.id)]),
    ]);
  if (open?.status === 'confirmed') return extendTrip(deps, open.id, { add: items, record: () => validated(deps.db, open.id) });

  await checkPrices(deps, listingRefsOf(deps.db, items));
  const tripId = transaction(deps.db, () => {
    const id = putOnTrip(deps.db, household, deps.clock.now(), open?.id, items);
    validated(deps.db, id);
    return id;
  });
  return getTrip(deps.db, tripId, deps.clock.now());
}

/**
 * Puts these Items on the Trip at their List quantity, starting a draft when no `tripId` is given,
 * and unpicks them. Returns the Trip's id. Runs inside the caller's transaction.
 */
export function putOnTrip(db: Database, household: number, now: Date, tripId: number | undefined, items: readonly Item[]): number {
  const id =
    tripId ??
    Number(
      db.prepare("INSERT INTO trips (household_id, status, created_at) VALUES (?, 'draft', ?)").run(household, now.toISOString()).lastInsertRowid,
    );
  const insert = db.prepare('INSERT INTO trip_items (trip_id, item_id, quantity, list_quantity) VALUES (?, ?, ?, ?)');
  for (const item of items) {
    insert.run(id, item.id, item.quantity, item.quantity);
    setPicked(db, item.id, false);
  }
  return id;
}

/** The Household's open Trip, draft or confirmed, or undefined when none is open. */
export function openTrip(db: Database, household: number): { id: number; status: TripStatus } | undefined {
  const id = openTripId(db, household);
  return id === undefined ? undefined : { id, status: tripRow(db, id).status };
}

/**
 * Confirms a draft Trip: each Item's assignment is frozen at today's prices, and the Trip's
 * Store lists are made from it. The Items stay on the List until the Trip is closed (#17, #34).
 */
export function confirmTrip(db: Database, clock: Clock, tripId: number): TripView {
  const trip = getTrip(db, tripId, clock.now());
  if (trip.status !== 'draft') throw new TripNotDraftError(refusalNamingMember(db, tripId, `Trip ${tripId} is already ${trip.status}`));

  transaction(db, () => {
    freezeAssignments(db, tripId, trip.items);
    db.prepare("UPDATE trips SET status = 'confirmed', confirmed_at = ?, confirmed_by = ? WHERE id = ?").run(
      clock.now().toISOString(),
      currentMember(),
      tripId,
    );
    recordTripEvent(db, clock, 'trip_confirmed', 'confirmed the Trip', tripSubjectsOf(db, tripId));
  });
  return getTrip(db, tripId, clock.now());
}

/** Stores each Item's shown assignment on the Trip, so the Store lists are read from it from now on. */
function freezeAssignments(db: Database, tripId: number, items: readonly TripItemView[]): void {
  const freeze = db.prepare(
    `UPDATE trip_items
     SET listing_id = ?, store = ?, product = ?, reason = ?, price_cents = ?, effective_price_cents = ?, offer = ?,
       price_from = ?
     WHERE trip_id = ? AND item_id = ?`,
  );
  for (const { itemId, best, reason } of items) {
    const { listingId, store, product, priceCents, effectivePriceCents, offer, priceFrom } = best;
    const frozenOffer = offer ? JSON.stringify(offer) : null;
    const frozen = [listingId, store.code, product, reason, priceCents, effectivePriceCents, frozenOffer, priceFrom];
    freeze.run(...frozen, tripId, itemId);
  }
}

/**
 * Rejects one option for an Item, for this Trip only: the next replan offers the next best one.
 * The Listing must be one the Item may be bought as (its Product or fallback Product).
 */
export function rejectOption(db: Database, clock: Clock, tripId: number, itemId: number, listingId: unknown): TripView {
  const row = draftTripItemRow(db, tripId, itemId);
  const accepted = tripChoices(db, tripId).accepted.get(itemId) ?? [];
  const candidates = withSuggestionInputs(db, toEngineItem(db, itemOf(db, itemId), row.quantity), accepted);
  const isCandidate = [...candidates.productListings, ...candidates.fallbackListings].some((l) => l.id === listingId);
  if (typeof listingId !== 'number' || !isCandidate) {
    throw new InvalidTripChoiceError(`Listing ${String(listingId)} is not an option for Item ${itemId}`);
  }
  transaction(db, () => {
    const { changes } = db.prepare('INSERT OR IGNORE INTO trip_rejected_options (trip_id, item_id, listing_id) VALUES (?, ?, ?)').run(tripId, itemId, listingId);
    if (changes === 0) return; // rejected already: nothing changed
    const name = itemName(itemOf(db, itemId));
    const option = findListingById(db, listingId)?.name ?? 'an option';
    recordTripChange(db, clock, 'option_rejected', `rejected ${option} for ${name}`, [
      { type: 'rejected-option', tripId, itemId, name, listingId, before: false, after: true },
    ]);
  });
  return getTrip(db, tripId, clock.now());
}

/** Takes back a rejection: the option is offered again. */
export function restoreOption(db: Database, clock: Clock, tripId: number, itemId: number, listingId: number): TripView {
  draftTripItemRow(db, tripId, itemId);
  transaction(db, () => {
    const { changes } = db.prepare('DELETE FROM trip_rejected_options WHERE trip_id = ? AND item_id = ? AND listing_id = ?').run(tripId, itemId, listingId);
    if (changes === 0) return;
    const name = itemName(itemOf(db, itemId));
    const option = findListingById(db, listingId)?.name ?? 'an option';
    recordTripChange(db, clock, 'option_restored', `took back the rejection of ${option} for ${name}`, [
      { type: 'rejected-option', tripId, itemId, name, listingId, before: true, after: false },
    ]);
  });
  return getTrip(db, tripId, clock.now());
}

/** Excludes a Store for this Trip only: every Item is replanned without it. */
export function excludeStore(db: Database, clock: Clock, tripId: number, store: unknown): TripView {
  draftTrip(db, tripId);
  if (typeof store !== 'string' || !isStoreCode(store)) throw new InvalidTripChoiceError(`No Store ${String(store)}`);
  transaction(db, () => {
    const { changes } = db.prepare('INSERT OR IGNORE INTO trip_excluded_stores (trip_id, store) VALUES (?, ?)').run(tripId, store);
    if (changes === 0) return;
    const name = storeName(db, store);
    recordTripChange(db, clock, 'store_left_out', `left ${name} out of the Trip`, [{ type: 'excluded-store', tripId, store, name, before: false, after: true }]);
  });
  return getTrip(db, tripId, clock.now());
}

/** Takes back a Store exclusion. */
export function includeStore(db: Database, clock: Clock, tripId: number, store: string): TripView {
  draftTrip(db, tripId);
  transaction(db, () => {
    const { changes } = db.prepare('DELETE FROM trip_excluded_stores WHERE trip_id = ? AND store = ?').run(tripId, store);
    if (changes === 0) return;
    const name = storeName(db, store);
    recordTripChange(db, clock, 'store_taken_back', `took ${name} back into the Trip`, [{ type: 'excluded-store', tripId, store, name, before: true, after: false }]);
  });
  return getTrip(db, tripId, clock.now());
}

/**
 * Accepts a suggestion for this Trip only. An Upsize suggestion swaps the Product compared (see
 * `withSuggestionInputs`); a multi-buy Offer suggestion raises the Trip's quantity of the Item.
 */
export function acceptSuggestion(
  db: Database,
  clock: Clock,
  tripId: number,
  itemId: number,
  suggestionId: string,
): TripView {
  offeredSuggestion(db, tripId, itemId, suggestionId, clock.now());
  transaction(db, () => {
    const quantity = draftTripItemRow(db, tripId, itemId).quantity;
    recordAcceptedSuggestion(db, tripId, itemId, suggestionId);
    const name = itemName(itemOf(db, itemId));
    recordTripChange(db, clock, 'suggestion_accepted', `accepted a suggestion for ${name}`, [
      {
        type: 'accepted-suggestion',
        tripId,
        itemId,
        name,
        suggestionId,
        before: { accepted: false, quantity },
        after: { accepted: true, quantity: draftTripItemRow(db, tripId, itemId).quantity },
      },
    ]);
  });
  return getTrip(db, tripId, clock.now());
}

/** The name of a Store, for the Activity. */
function storeName(db: Database, code: string): string {
  return allStores(db).find((store) => store.code === code)?.name ?? code;
}

/** What confirming, going back to draft or closing the Trip touches: the Trip, its Items on it and on the List. */
export function tripSubjectsOf(db: Database, tripId: number): string[] {
  return [
    `trip:${tripId}`,
    ...tripItemRows(db, tripId).flatMap((row) => [`item:${row.item_id}`, tripItemSubject(tripId, row.item_id)]),
  ];
}

/** Stores the Trip's acceptance of a suggestion; a multi-buy Offer suggestion also raises the Item's quantity. */
export function recordAcceptedSuggestion(db: Database, tripId: number, itemId: number, suggestionId: string): void {
  db.prepare('INSERT INTO trip_accepted_suggestions (trip_id, item_id, suggestion_id) VALUES (?, ?, ?)').run(
    tripId,
    itemId,
    suggestionId,
  );
  const quantity = multibuyQuantity(suggestionId);
  if (quantity !== undefined) {
    db.prepare('UPDATE trip_items SET quantity = ? WHERE trip_id = ? AND item_id = ?').run(quantity, tripId, itemId);
  }
}

/** The option the Item is bought as on this Trip, draft or confirmed; undefined when it is not matched or not on it. */
export function optionOnTrip(trip: TripView, itemId: number): OptionView | undefined {
  return trip.items.find((item) => item.itemId === itemId)?.best;
}

/** Rejects a suggestion: remembered on the Item, so it is not made again on any later Trip. */
export function rejectSuggestion(
  db: Database,
  clock: Clock,
  tripId: number,
  itemId: number,
  suggestionId: string,
): TripView {
  offeredSuggestion(db, tripId, itemId, suggestionId, clock.now());
  rememberRejectedSuggestion(db, clock, itemId, suggestionId);
  return getTrip(db, tripId, clock.now());
}

/** Checks that the draft Trip is making this suggestion for this Item right now. */
function offeredSuggestion(db: Database, tripId: number, itemId: number, suggestionId: string, now: Date): void {
  draftTripItemRow(db, tripId, itemId);
  const item = getTrip(db, tripId, now).items.find((i) => i.itemId === itemId);
  if (!item?.suggestions.some((s) => s.id === suggestionId)) {
    throw new UnknownSuggestionError(`No suggestion ${suggestionId} for Item ${itemId} on Trip ${tripId}`);
  }
}

function draftTrip(db: Database, tripId: number): TripRow {
  const trip = db.prepare('SELECT id, household_id, status, created_at, confirmed_at, closed_at, confirmed_by, closed_by FROM trips WHERE id = ?').get(tripId) as
    | TripRow
    | undefined;
  if (!trip) throw new UnknownTripError(`No Trip ${tripId}`);
  if (trip.status !== 'draft') throw new TripNotDraftError(refusalNamingMember(db, tripId, `Trip ${tripId} is already ${trip.status}`));
  return trip;
}

function draftTripItemRow(db: Database, tripId: number, itemId: number): TripItemRow {
  draftTrip(db, tripId);
  const row = tripItemRows(db, tripId).find((r) => r.item_id === itemId);
  if (!row) throw new UnknownTripItemError(`Item ${itemId} is not on Trip ${tripId}`);
  return row;
}

/** The Household's most recently created Trip, draft or not. */
export function latestTrip(db: Database, household: number, now: Date): TripView {
  const row = db.prepare('SELECT MAX(id) AS id FROM trips WHERE household_id = ?').get(household) as { id: number | null };
  if (row.id === null) throw new UnknownTripError('No Trip yet');
  return getTrip(db, row.id, now);
}

/** Throws unless the Trip is this Household's: a Household cannot see or change another's Trips. */
export function requireTripOf(db: Database, household: number, tripId: number): void {
  const row = db.prepare('SELECT household_id FROM trips WHERE id = ?').get(tripId) as { household_id: number } | undefined;
  if (row?.household_id !== household) throw new UnknownTripError(`No Trip ${tripId}`);
}

/** `now` decides which prices are shown as stale, and which Offers a draft runs with. */
export function getTrip(db: Database, tripId: number, now: Date): TripView {
  const trip = db
    .prepare('SELECT id, household_id, status, created_at, confirmed_at, closed_at, confirmed_by, closed_by FROM trips WHERE id = ?')
    .get(tripId) as
    | TripRow
    | undefined;
  if (!trip) throw new UnknownTripError(`No Trip ${tripId}`);
  const rows = tripItemRows(db, tripId);
  const choices = tripChoices(db, tripId);
  const assignments = trip.status === 'draft' ? planDraft(db, trip.household_id, rows, choices, now) : frozenAssignments(db, rows);
  const broken = brokenConnectors(db);
  const priceFrom = trip.status === 'draft' ? lastKnownPriceDays(broken) : frozenPriceDays(rows);
  return {
    ...toTripView(db, trip, rows, assignments, choices.accepted, now, priceFrom),
    ...choices.view,
    brokenConnectors: broken,
  };
}

/** At a broken Store, each price is the last known one, from the day it was last seen. */
export function lastKnownPriceDays(broken: readonly BrokenConnector[]): PriceFrom {
  const stores = new Set(broken.map((b) => b.store.code));
  return (listing) => (stores.has(listing.store.code) ? householdDay(new Date(listing.updatedAt)) : null);
}

/** A confirmed Trip keeps the labels its prices had on confirmation. */
function frozenPriceDays(rows: readonly TripItemRow[]): PriceFrom {
  const byListing = new Map(rows.map((row) => [row.listing_id, row.price_from]));
  return (listing) => byListing.get(listing.id) ?? null;
}

interface TripRow {
  id: number;
  household_id: number;
  status: TripStatus;
  created_at: string;
  confirmed_at: string | null;
  closed_at: string | null;
  confirmed_by: number | null;
  closed_by: number | null;
}

interface TripItemRow {
  item_id: number;
  quantity: number;
  listing_id: number | null;
  store: StoreCode | null;
  product: Option['product'] | null;
  reason: AssignmentReason | null;
  price_cents: number | null;
  effective_price_cents: number | null;
  /** The frozen OfferView as JSON (#22). */
  offer: string | null;
  /** The frozen "price from" day. */
  price_from: string | null;
  ticked_at: string | null;
  ticked_by: number | null;
  /** The List's quantity the Trip last took; NULL on rows from before #34 (then the Trip's quantity). */
  list_quantity: number | null;
}

function tripItemRows(db: Database, tripId: number): TripItemRow[] {
  return db
    .prepare(
      `SELECT item_id, quantity, listing_id, store, product, reason, price_cents, effective_price_cents, offer, price_from, ticked_at, ticked_by,
         list_quantity
       FROM trip_items WHERE trip_id = ? ORDER BY id`,
    )
    .all(tripId) as unknown as TripItemRow[];
}

/**
 * The Trip-scoped choices made during Validation: rejected options and excluded Stores (#19),
 * and accepted suggestions (#20).
 */
interface TripChoices {
  view: Pick<TripView, 'rejectedOptions' | 'excludedStores'>;
  /** Suggestion ids accepted on the Trip, by Item id. */
  accepted: AcceptedSuggestions;
}

type AcceptedSuggestions = Map<number, string[]>;

function acceptedSuggestions(db: Database, tripId: number): AcceptedSuggestions {
  const rows = db
    .prepare('SELECT item_id, suggestion_id FROM trip_accepted_suggestions WHERE trip_id = ? ORDER BY rowid')
    .all(tripId) as Array<{ item_id: number; suggestion_id: string }>;
  const byItem: AcceptedSuggestions = new Map();
  for (const row of rows) byItem.set(row.item_id, [...(byItem.get(row.item_id) ?? []), row.suggestion_id]);
  return byItem;
}

function tripChoices(db: Database, tripId: number): TripChoices {
  const stores = allStores(db);
  const rejectedOptions = (
    db
      .prepare('SELECT item_id, listing_id FROM trip_rejected_options WHERE trip_id = ? ORDER BY rowid')
      .all(tripId) as Array<{ item_id: number; listing_id: number }>
  ).flatMap((r) => {
    const listing = findListingById(db, r.listing_id);
    return listing ? [{ itemId: r.item_id, listingId: r.listing_id, store: listing.store, name: listing.name }] : [];
  });
  const excluded = (db.prepare('SELECT store FROM trip_excluded_stores WHERE trip_id = ?').all(tripId) as Array<{
    store: StoreCode;
  }>).map((r) => r.store);
  const excludedStores = stores.filter((s) => excluded.includes(s.code));
  return { view: { rejectedOptions, excludedStores }, accepted: acceptedSuggestions(db, tripId) };
}

/**
 * Runs the comparison engine over the Trip's Items at current prices and current settings,
 * honouring the Trip's choices.
 */
function planDraft(
  db: Database,
  household: number,
  rows: readonly TripItemRow[],
  choices: TripChoices,
  now: Date,
  established?: EstablishedTrip,
): Assignment[] {
  const { rejectedOptions, excludedStores } = choices.view;
  const items = rows.map((row) => ({
    ...withSuggestionInputs(db, toEngineItem(db, itemOf(db, row.item_id), row.quantity), choices.accepted.get(row.item_id) ?? []),
    rejectedListingIds: rejectedOptions.filter((r) => r.itemId === row.item_id).map((r) => r.listingId),
  }));
  const { moveThresholdCents, storeCap } = getSettings(db, household);
  return planTrip({
    items,
    rules: { moveThresholdCents, storeCap },
    excludedStores: excludedStores.map((s) => s.code),
    offers: runningOffersByListing(db, now),
    established,
  }).assignments;
}

/**
 * Adds what the suggestion stage needs: the Item's remembered rejections and its Product's other
 * Pack sizes. An accepted Upsize suggestion makes the larger Product the one compared for this
 * Trip (the latest one accepted, while some Store still sells it).
 */
function withSuggestionInputs(db: Database, item: EngineItem, accepted: readonly string[]): EngineItem {
  if (item.kind !== 'product') return item;
  let { productListings } = item;
  for (const id of accepted) {
    const productId = upsizedProductId(id);
    const upsized = productId === undefined ? [] : listingsOfProduct(db, householdOfItem(db, item.itemId), productId);
    if (upsized.length > 0) productListings = upsized;
  }
  const productId = productListings[0]?.productId ?? null;
  return {
    ...item,
    productListings,
    otherPackSizeListings: productId === null ? [] : otherPackSizeListings(db, productId, storesInUse(db, householdOfItem(db, item.itemId))),
    rejectedSuggestions: rejectedSuggestions(db, item.itemId),
  };
}

/**
 * What the engine needs to know about an Item: the Listings it may be bought as. A Store brand
 * item is never compared, so only its own Listing counts, at its own Store, and only while sold.
 */
export function toEngineItem(db: Database, item: Item, quantity: number): EngineItem {
  const household = householdOfItem(db, item.id);
  const stores = storesInUse(db, household);
  /** What is sold at the Stores in use, and the Stores not in use that sell it too (ADR-0014). */
  const split = (listings: Listing[]) => ({
    used: listings.filter((l) => stores.includes(l.store.code)),
    unused: listings.filter((l) => !stores.includes(l.store.code)).map((l) => l.store.code),
  });
  if (item.kind === 'store_brand') {
    const own = split(
      productListingsAtAnyStore(db, household, item.listing.listingId).filter(
        (listing) => listing.id === item.listing.listingId && listing.store.code === item.store.code,
      ),
    );
    return { itemId: item.id, kind: item.kind, quantity, productListings: own.used, fallbackListings: [], soldAtUnusedStores: own.unused };
  }
  const chosen = split(productListingsAtAnyStore(db, household, item.product.listingId));
  const fallback = split(item.fallback ? productListingsAtAnyStore(db, household, item.fallback.listingId) : []);
  return {
    itemId: item.id,
    kind: item.kind,
    quantity,
    productListings: chosen.used,
    fallbackListings: fallback.used,
    soldAtUnusedStores: STORE_CODES.filter((code) => [...chosen.unused, ...fallback.unused].includes(code)),
  };
}

function householdOfItem(db: Database, itemId: number): number {
  return Number((db.prepare('SELECT household_id FROM items WHERE id = ?').get(itemId) as { household_id: number }).household_id);
}

/** The name the shopper knows the Item by. */
function itemName(item: Item): string {
  return chosenListing(item).name;
}

/**
 * The Listings a Price check of these Items asks about, in the order to ask them: a Store that runs
 * out of time keeps the last known prices of those at the end (one that answers one Listing per
 * request gets through only some). The Items' own Listings come first, `groups` after one another,
 * then the other Pack sizes. Within each, the least recently checked come first, so that one check
 * after another gets to all of them.
 */
export function listingRefsOf(db: Database, ...groups: ReadonlyArray<readonly Item[]>): ListingRef[] {
  const leastRecentlyChecked = (listings: Listing[]) =>
    listings.sort((a, b) => (a.updatedAt < b.updatedAt ? -1 : a.updatedAt > b.updatedAt ? 1 : 0));
  const own = groups.map((items) =>
    leastRecentlyChecked(
      items.flatMap((item) => {
        const { productListings, fallbackListings } = toEngineItem(db, item, item.quantity);
        return [...productListings, ...fallbackListings];
      }),
    ),
  );
  const otherPacks = groups.flat().flatMap((item) => {
    if (item.kind !== 'product') return [];
    const productId = toEngineItem(db, item, item.quantity).productListings[0]?.productId ?? null;
    return productId === null ? [] : otherPackSizeListings(db, productId, storesInUse(db, householdOfItem(db, item.id)));
  });
  const listings = [...own.flat(), ...leastRecentlyChecked(otherPacks)];
  const byId = new Map(
    listings.map((listing) => [listing.id, { store: listing.store.code, storeListingId: listing.storeListingId }]),
  );
  return [...byId.values()];
}

/** A confirmed Trip's assignments, as frozen on confirmation. */
function frozenAssignments(db: Database, rows: readonly TripItemRow[]): Assignment[] {
  return rows.map((row): Assignment => {
    const listing = row.listing_id === null ? undefined : findListingById(db, row.listing_id);
    if (!listing || row.price_cents === null || row.effective_price_cents === null || !row.product) {
      return { itemId: row.item_id, status: 'not_matched', reason: 'no_listing', soldAt: [] };
    }
    const option: Option = {
      listing: atPrice(listing, row.price_cents),
      product: row.product,
      offer: row.offer ? { listingId: listing.id, ...(JSON.parse(row.offer) as OfferView) } : null,
      effectivePriceCents: row.effective_price_cents,
    };
    return {
      itemId: row.item_id,
      status: 'assigned',
      option,
      reason: row.reason ?? 'cheapest',
      options: [option],
      suggestions: [],
    };
  });
}

/** The Listing as it was priced when the Trip was confirmed. */
function atPrice(listing: Listing, priceCents: number): Listing {
  return {
    ...listing,
    priceCents,
    unitPrice: listing.packSize ? unitPrice(priceCents, listing.packSize) : null,
  };
}

function toTripView(
  db: Database,
  trip: TripRow,
  rows: readonly TripItemRow[],
  assignments: readonly Assignment[],
  accepted: AcceptedSuggestions,
  now: Date,
  priceFrom: PriceFrom,
): Omit<TripView, 'rejectedOptions' | 'excludedStores' | 'brokenConnectors'> {
  // A confirmed Trip keeps judging its prices as of the day it was confirmed.
  const pricedAt = trip.confirmed_at === null ? now : new Date(trip.confirmed_at);
  const usualPriceOf: UsualPriceOf = (listing) => usualPriceCents(db, listing.id, pricedAt) ?? listing.priceCents;
  const storeViews = allStores(db);
  const items: TripItemView[] = [];
  const notMatched: NotMatchedView[] = [];
  rows.forEach((row, index) => {
    const assignment = assignments[index]!;
    const base = { itemId: row.item_id, name: itemName(itemOf(db, row.item_id)), quantity: row.quantity };
    if (assignment.status === 'not_matched') {
      const soldAt = storeViews.filter((store) => assignment.soldAt.includes(store.code));
      notMatched.push({ ...base, reason: assignment.reason, soldAt });
    }
    else {
      items.push({
        ...base,
        best: toOptionView(assignment.option, row.quantity, usualPriceOf, priceFrom, now),
        reason: assignment.reason,
        options: assignment.options.map((option) => toOptionView(option, row.quantity, usualPriceOf, priceFrom, now)),
        suggestions: assignment.suggestions.map((s) => toSuggestionView(s, usualPriceOf, priceFrom, now)),
        acceptedSuggestions: accepted.get(row.item_id) ?? [],
      });
    }
  });
  const ticks = new Map(rows.map((row) => [row.item_id, { at: row.ticked_at, by: memberLabel(db, row.ticked_by) }]));
  const storeLists = trip.status === 'draft' ? [] : toStoreLists(items, ticks);
  return {
    id: trip.id,
    status: trip.status,
    createdAt: trip.created_at,
    confirmedAt: trip.confirmed_at,
    closedAt: trip.closed_at,
    confirmedBy: trip.status === 'draft' ? null : memberLabel(db, trip.confirmed_by),
    closedBy: memberLabel(db, trip.closed_by),
    items,
    notMatched,
    storeLists,
    totalCents: sum(items.map((item) => item.best.effectivePriceCents)),
  };
}

/** Store lists in the fixed Store order, each with its Items in List order. */
function toStoreLists(items: readonly TripItemView[], ticks: ReadonlyMap<number, { at: string | null; by: string | null }>): StoreListView[] {
  const byStore = new Map<StoreCode, StoreListView>();
  for (const item of items) {
    const { store } = item.best;
    const list = byStore.get(store.code) ?? { store, items: [], totalCents: 0 };
    const ticked = ticks.get(item.itemId)?.at ?? null;
    list.items.push({
      itemId: item.itemId,
      name: item.name,
      quantity: item.quantity,
      option: item.best,
      ticked: ticked !== null,
      tickedAt: ticked,
      tickedBy: ticked === null ? null : (ticks.get(item.itemId)?.by ?? null),
    });
    list.totalCents += item.best.effectivePriceCents;
    byStore.set(store.code, list);
  }
  return [...byStore.values()].sort((a, b) => byStoreOrder(a.store, b.store));
}

export function toSuggestionView(
  suggestion: Suggestion,
  usualPriceOf: UsualPriceOf,
  priceFrom: PriceFrom,
  now: Date,
): SuggestionView {
  const { id, kind, option, quantity, savingsCents } = suggestion;
  return { id, kind, option: toOptionView(option, quantity, usualPriceOf, priceFrom, now), quantity, savingsCents };
}

/** The usual price of one item of a Listing, to judge an option against. */
export type UsualPriceOf = (listing: Listing) => number;

/** `quantity` is how many items the option's Effective price buys. */
export function toOptionView(
  option: Option,
  quantity: number,
  usualPriceOf: UsualPriceOf,
  priceFrom: PriceFrom,
  now: Date,
): OptionView {
  const { listing } = option;
  const usual = usualPriceOf(listing);
  return {
    listingId: listing.id,
    store: listing.store,
    name: listing.name,
    packSize: listing.packSize,
    // What one kg (L, piece) costs on this Trip: the Effective price, so an Offer the quantity takes counts.
    unitPrice: listing.packSize ? unitPrice(option.effectivePriceCents / quantity, listing.packSize) : null,
    comparable: listing.comparable,
    priceCents: listing.priceCents,
    effectivePriceCents: option.effectivePriceCents,
    product: option.product,
    offer: option.offer ? toOfferView(option.offer) : null,
    url: listing.url,
    priceAt: listing.updatedAt,
    stale: isOlderThanStaleLimit(listing.updatedAt, now),
    priceFrom: priceFrom(listing),
    priceStatus: priceStatus(option.effectivePriceCents, quantity, usual),
    usualPriceCents: usual,
  };
}

function toOfferView({ listingId: _listingId, ...view }: Offer): OfferView {
  return view;
}

function itemOf(db: Database, itemId: number): Item {
  const item = findItem(db, itemId);
  if (!item) throw new Error(`Trip refers to missing Item ${itemId}`);
  return item;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** Plans one Item, not on the Trip, as Validating it alone now would. */
export function oneItemPlanner(db: Database, household: number, now: Date): (item: Item) => Assignment {
  const openId = openTripId(db, household);
  const open = openId === undefined ? undefined : tripRow(db, openId);
  const excludedStores = open ? tripChoices(db, open.id).view.excludedStores.map((s) => s.code) : [];
  const established = open?.status === 'confirmed' ? establishedTrip(tripItemRows(db, open.id)) : undefined;
  const { moveThresholdCents, storeCap } = getSettings(db, household);
  const offers = runningOffersByListing(db, now);
  return (item) =>
    planTrip({
      items: [withSuggestionInputs(db, toEngineItem(db, item, item.quantity), [])],
      rules: { moveThresholdCents, storeCap },
      excludedStores,
      offers,
      established,
    }).assignments[0]!;
}

/** Which Items of a confirmed Trip to plan again, as extending it to the List would (#34). */
interface Replan {
  /** Unticked Trip Items whose List quantity is not the one the Trip took: their accepted suggestions go. */
  changed: Item[];
  /** Unticked Trip Items to plan again. */
  replan: TripItemRow[];
  /** Unticked Trip Items no longer on the List: they drop out. */
  removed: TripItemRow[];
  /** The Items the engine plans: those replanned, then those added. */
  toPlan: Item[];
}

/** What extending a confirmed Trip does besides keeping it up with the List. */
interface ExtendOptions {
  /** Plan every unticked Item again, not just the changed ones: the Trip's Price check. */
  repriceAll?: boolean;
  /** Items to put on the Trip, e.g. Validation's Picked Items (unpicked as they go on). */
  add?: readonly Item[];
  /** Writes the Activity entry of the change, inside its transaction. */
  record?: () => void;
}

/**
 * The Items to plan again: unticked Items whose quantity changed, not matched ones, and ones whose
 * frozen Listing no longer fits (every unticked Item with `repriceAll`), and the added ones.
 */
function replanOf(db: Database, tripId: number, { repriceAll = false, add = [] }: ExtendOptions): Replan {
  const household = (db.prepare('SELECT household_id FROM trips WHERE id = ?').get(tripId) as { household_id: number }).household_id;
  const list = new Map(listItems(db, household).map((item) => [item.id, item]));
  const replan: Replan = { changed: [], replan: [], removed: [], toPlan: [] };
  for (const row of tripItemRows(db, tripId)) {
    if (row.ticked_at !== null) continue; // a tick is final: ticked Items are never changed
    const item = list.get(row.item_id);
    if (!item) {
      replan.removed.push(row);
      continue;
    }
    // Bought at a Store the Household no longer uses: the confirmed Trip keeps it as it is (ADR-0014).
    if (row.store !== null && isStoreCode(row.store) && !storesInUse(db, household).includes(row.store)) continue;
    const quantityChanged = item.quantity !== (row.list_quantity ?? row.quantity);
    if (quantityChanged) replan.changed.push(item);
    const { productListings, fallbackListings } = toEngineItem(db, item, item.quantity);
    const frozenStillFits = [...productListings, ...fallbackListings].some((l) => l.id === row.listing_id);
    if (repriceAll || quantityChanged || !frozenStillFits) {
      replan.replan.push(row);
      replan.toPlan.push(item);
    }
  }
  replan.toPlan.push(...add);
  return replan;
}

/**
 * Brings the open confirmed Trip up to the List (#34, see how-it-works) and adds the Items in `add`
 * (Validation's Picked Items, which it unpicks), after a Price check of the Items it plans.
 * Existing assignments and ticks stay as frozen. New Items, and unticked Items whose quantity
 * changed or that need another go, are planned by the engine under the Trip's Stores and main
 * Store; Items that left the List unticked drop out.
 */
export async function extendTrip(deps: AppDeps, tripId: number, options: ExtendOptions = {}): Promise<TripView> {
  const trip = confirmedTrip(deps.db, tripId, deps.clock.now());
  const { toPlan, removed } = replanOf(deps.db, tripId, options);
  if (toPlan.length === 0 && removed.length === 0) return trip;
  await checkPrices(deps, listingRefsOf(deps.db, toPlan));
  return replanTrip(deps.db, deps.clock.now(), tripId, options);
}

/**
 * Extends the confirmed Trip as `extendTrip` does, at the prices as they are now, with no Price
 * check: for a caller that has just checked them, like the List's Price check.
 */
export function replanTrip(db: Database, now: Date, tripId: number, options: ExtendOptions = {}): TripView {
  const trip = confirmedTrip(db, tripId, now);
  const { changed, replan, removed, toPlan } = replanOf(db, tripId, options);
  if (toPlan.length === 0 && removed.length === 0) return trip;

  transaction(db, () => {
    for (const row of removed) leaveTrip(db, tripId, row.item_id);
    const unfreeze = db.prepare(
      `UPDATE trip_items SET quantity = ?, list_quantity = ?, listing_id = NULL, store = NULL, product = NULL,
         reason = NULL, price_cents = NULL, effective_price_cents = NULL, offer = NULL, price_from = NULL
       WHERE trip_id = ? AND item_id = ?`,
    );
    for (const row of replan) {
      const item = itemOf(db, row.item_id);
      unfreeze.run(item.quantity, item.quantity, tripId, row.item_id);
    }
    for (const item of changed) {
      db.prepare('DELETE FROM trip_accepted_suggestions WHERE trip_id = ? AND item_id = ?').run(tripId, item.id);
    }
    putOnTrip(db, tripRow(db, tripId).household_id, now, tripId, options.add ?? []);
    planAndFreeze(db, tripId, new Set(toPlan.map((item) => item.id)), now);
    options.record?.();
  });
  return getTrip(db, tripId, now);
}

function confirmedTrip(db: Database, tripId: number, now: Date): TripView {
  const trip = getTrip(db, tripId, now);
  if (trip.status !== 'confirmed') throw new TripNotConfirmedError(refusalNamingMember(db, tripId, `Trip ${tripId} is ${trip.status}, not being shopped`));
  return trip;
}

/**
 * Plans these Items of a confirmed Trip under its Stores and main Store (read from its other Items)
 * and freezes their assignments. Returns the Items that were assigned; the rest are not matched.
 */
export function planAndFreeze(db: Database, tripId: number, ids: ReadonlySet<number>, now: Date): TripItemView[] {
  const rows = tripItemRows(db, tripId);
  const planned = rows.filter((row) => ids.has(row.item_id));
  const established = establishedTrip(rows.filter((row) => !ids.has(row.item_id)));
  const choices = tripChoices(db, tripId);
  const assignments = planDraft(db, tripRow(db, tripId).household_id, planned, choices, now, established);
  const asDraft: TripRow = { ...tripRow(db, tripId), status: 'draft', confirmed_at: null };
  const priceFrom = lastKnownPriceDays(brokenConnectors(db));
  const view = toTripView(db, asDraft, planned, assignments, choices.accepted, now, priceFrom);
  freezeAssignments(db, tripId, view.items);
  return view.items;
}

/** The Trip after its Price check, with when it ran and what each Store answered. */
export interface TripPriceCheckView extends TripView {
  /** When the Price check ran (ISO 8601), by the app's clock. */
  checkedAt: string;
  /** For each Store with a Connector, how many Listings were checked and how many keep their last known prices. */
  stores: StorePriceCheck[];
}

/**
 * The Trip's Price check ("Check prices" on the Trip page; the shopper may shop tomorrow, not
 * today): checks the prices and Offers of its unticked Items, then plans them again. A draft is
 * replanned from the new prices as it is shown. Ticked Items keep what they were ticked as; the
 * Store lists keep their Stores.
 */
export async function checkTripPrices(deps: AppDeps, tripId: number): Promise<TripPriceCheckView> {
  const { db, clock } = deps;
  const trip = getTrip(db, tripId, clock.now());
  if (trip.status === 'closed') throw new TripNotConfirmedError(refusalNamingMember(db, tripId, `Trip ${tripId} is closed`));
  const confirmed = trip.status === 'confirmed';
  const items = confirmed
    ? replanOf(db, tripId, { repriceAll: true }).toPlan
    : tripItemRows(db, tripId).map((row) => itemOf(db, row.item_id));
  const stores = await checkPrices(deps, listingRefsOf(db, items));
  const checked = confirmed ? replanTrip(db, clock.now(), tripId, { repriceAll: true }) : getTrip(db, tripId, clock.now());
  recordTripEvent(db, clock, 'prices_checked', 'checked prices');
  return { ...checked, checkedAt: clock.now().toISOString(), stores };
}

/**
 * The List's quantity of an Item on the open Trip is its quantity on the Trip. A draft takes it as
 * it is; a confirmed Trip plans the Item again at the new quantity. A ticked Item is bought and
 * keeps the quantity it was ticked with.
 */
export async function syncQuantityToOpenTrip(deps: AppDeps, itemId: number): Promise<void> {
  const { db } = deps;
  const tripId = openTripId(db, currentHousehold());
  if (tripId === undefined) return;
  const row = tripItemRows(db, tripId).find((r) => r.item_id === itemId);
  const item = findItem(db, itemId);
  if (!row || !item || row.ticked_at !== null || item.quantity === (row.list_quantity ?? row.quantity)) return;
  if (tripRow(db, tripId).status === 'confirmed') {
    await extendTrip(deps, tripId);
    return;
  }
  transaction(db, () => {
    db.prepare('UPDATE trip_items SET quantity = ?, list_quantity = ? WHERE trip_id = ? AND item_id = ?').run(
      item.quantity,
      item.quantity,
      tripId,
      itemId,
    );
    db.prepare('DELETE FROM trip_accepted_suggestions WHERE trip_id = ? AND item_id = ?').run(tripId, itemId);
  });
}

/** An Item taken off the List leaves the open Trip too, unless it is ticked: that is a purchase. */
export function dropFromOpenTrip(db: Database, household: number, itemId: number): void {
  const tripId = openTripId(db, household);
  if (tripId === undefined) return;
  const ticked = db.prepare('SELECT 1 FROM trip_items WHERE trip_id = ? AND item_id = ? AND ticked_at IS NOT NULL').get(tripId, itemId);
  if (!ticked) leaveTrip(db, tripId, itemId);
}

/**
 * Takes an Item off a Trip with what was decided for it there (accepted suggestions, rejected
 * options), so the Item comes back fresh if it is validated onto the Trip again.
 */
export function leaveTrip(db: Database, tripId: number, itemId: number): void {
  db.prepare('DELETE FROM trip_items WHERE trip_id = ? AND item_id = ?').run(tripId, itemId);
  db.prepare('DELETE FROM trip_accepted_suggestions WHERE trip_id = ? AND item_id = ?').run(tripId, itemId);
  db.prepare('DELETE FROM trip_rejected_options WHERE trip_id = ? AND item_id = ?').run(tripId, itemId);
}

/** How many of these Items are on the open Trip unticked, so would leave it if removed from the List. */
export function countLeavingOpenTrip(db: Database, household: number, itemIds: readonly number[]): number {
  const tripId = openTripId(db, household);
  if (tripId === undefined || itemIds.length === 0) return 0;
  const rows = db.prepare('SELECT item_id FROM trip_items WHERE trip_id = ? AND ticked_at IS NULL').all(tripId) as Array<{
    item_id: number;
  }>;
  const leaving = new Set(itemIds);
  return rows.filter((row) => leaving.has(row.item_id)).length;
}

function tripRow(db: Database, tripId: number): TripRow {
  return db.prepare('SELECT id, household_id, status, created_at, confirmed_at, closed_at, confirmed_by, closed_by FROM trips WHERE id = ?').get(tripId) as unknown as TripRow;
}

/**
 * The Stores a confirmed Trip already uses, and its main Store, read from the frozen rows: an Item
 * kept at the main Store has reason 'cheapest', 'move_threshold' or 'store_cap'. Without such an
 * Item (all Store brand or moved) the Store with the most Items is the main one.
 */
function establishedTrip(frozen: readonly TripItemRow[]): EstablishedTrip | undefined {
  // Nothing more can be bought at Lidl, so it counts for neither the Store cap nor the main Store.
  const bought = frozen.filter((row) => row.store !== null && isStoreCode(row.store));
  if (bought.length === 0) return undefined;
  const stores = STORE_CODES.filter((code) => bought.some((row) => row.store === code));
  const atMain = bought.find((row) => row.reason === 'cheapest' || row.reason === 'move_threshold' || row.reason === 'store_cap');
  const count = (code: StoreCode) => bought.filter((row) => row.store === code).length;
  const main = atMain?.store ?? [...stores].sort((a, b) => count(b) - count(a))[0]!;
  return { stores, main };
}
