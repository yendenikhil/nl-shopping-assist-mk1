/**
 * Trips (GLOSSARY: Trip, Validation, Store list). Validating the List snapshots its Items into a
 * draft Trip. While draft, the Trip's plan is recomputed by the comparison engine from current
 * prices every time it is shown, so Trip-scoped choices (#19, #20) only have to be stored as
 * inputs. Confirming freezes each Item's assignment, and the Store lists are read from that.
 */
import type { Clock } from '../../clock.ts';
import { transaction, type Database } from '../../db/database.ts';
import type { AppDeps } from '../../deps.ts';
import type { ListingRef } from '../../price-sources/price-source.ts';
import { isStoreCode, STORE_CODES, type StoreCode } from '../../stores.ts';
import { productListings } from '../catalogue/products.ts';
import { isStale } from '../hand-entered-prices/hand-entered-prices.ts';
import { findListingById, type Listing } from '../catalogue/listings.ts';
import { unitPrice, type PackSize, type UnitPrice } from '../catalogue/pack-size.ts';
import { findItem, type Item, listItems } from '../list/running-list.ts';
import { getSettings } from '../settings/settings.ts';
import { type Assignment, type AssignmentReason, type EngineItem, type Option, planTrip } from './comparison-engine.ts';
import { refreshListingsLive } from './live-refresh.ts';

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
  url: string;
  /** The shopper typed this price in (#21); there is no source to refresh it from. */
  handEntered: boolean;
  /** A hand-entered price more than 14 days old. It is still compared, but shown as stale. */
  stale: boolean;
}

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
}

/** An Item no Store sells now: the shopper is asked for a substitute. */
export interface NotMatchedView {
  itemId: number;
  name: string;
  quantity: number;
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
  items: TripItemView[];
  notMatched: NotMatchedView[];
  /** One per Store with something to buy there. Empty until the Trip is confirmed. */
  storeLists: StoreListView[];
  totalCents: number;
  /** Options the shopper rejected on this Trip, per Item (#19). */
  rejectedOptions: RejectedOptionView[];
  /** Stores the shopper excluded for this Trip (#19), in Store order. */
  excludedStores: Array<{ code: StoreCode; name: string }>;
}

export interface RejectedOptionView {
  itemId: number;
  listingId: number;
  store: { code: StoreCode; name: string };
  name: string;
}

export class EmptyListError extends Error {}
export class UnknownTripError extends Error {}
export class TripNotDraftError extends Error {}
/** The Item is not on the Trip. */
export class UnknownTripItemError extends Error {}
/** A rejection or exclusion that makes no sense for this Trip, e.g. a Listing that is not an option. */
export class InvalidTripChoiceError extends Error {}

/**
 * Validation: refreshes the List's prices live (best effort), then snapshots the List into a new
 * draft Trip. An earlier unconfirmed draft is discarded, so there is at most one draft.
 */
export async function validateList(deps: AppDeps): Promise<TripView> {
  const items = listItems(deps.db);
  if (items.length === 0) throw new EmptyListError('The List is empty');

  try {
    await refreshListingsLive(deps, listingRefsOf(deps.db, items));
  } catch (error) {
    console.warn(`Live refresh failed, using the last known prices: ${(error as Error).message}`);
  }

  const tripId = transaction(deps.db, () => {
    deps.db.prepare("DELETE FROM trips WHERE status = 'draft'").run();
    const { lastInsertRowid } = deps.db
      .prepare("INSERT INTO trips (status, created_at) VALUES ('draft', ?)")
      .run(deps.clock.now().toISOString());
    const id = Number(lastInsertRowid);
    const insert = deps.db.prepare('INSERT INTO trip_items (trip_id, item_id, quantity) VALUES (?, ?, ?)');
    for (const item of listItems(deps.db)) insert.run(id, item.id, item.quantity);
    return id;
  });
  return getTrip(deps.db, tripId, deps.clock.now());
}

/**
 * Confirms a draft Trip: each Item's assignment is frozen at today's prices, and the Trip's
 * Store lists are made from it. The Items stay on the List until bought (#17 closes the Trip).
 */
export function confirmTrip(db: Database, clock: Clock, tripId: number): TripView {
  const trip = getTrip(db, tripId, clock.now());
  if (trip.status !== 'draft') throw new TripNotDraftError(`Trip ${tripId} is already ${trip.status}`);

  transaction(db, () => {
    const freeze = db.prepare(
      `UPDATE trip_items
       SET listing_id = ?, store = ?, product = ?, reason = ?, price_cents = ?, effective_price_cents = ?
       WHERE trip_id = ? AND item_id = ?`,
    );
    for (const { itemId, best, reason } of trip.items) {
      const { listingId, store, product, priceCents, effectivePriceCents } = best;
      freeze.run(listingId, store.code, product, reason, priceCents, effectivePriceCents, tripId, itemId);
    }
    db.prepare("UPDATE trips SET status = 'confirmed', confirmed_at = ? WHERE id = ?").run(
      clock.now().toISOString(),
      tripId,
    );
  });
  return getTrip(db, tripId, clock.now());
}

/**
 * Rejects one option for an Item, for this Trip only: the next replan offers the next best one.
 * The Listing must be one the Item may be bought as (its Product or fallback Product).
 */
export function rejectOption(db: Database, tripId: number, itemId: number, listingId: unknown, now: Date): TripView {
  const row = draftTripItemRow(db, tripId, itemId);
  const candidates = toEngineItem(db, itemOf(db, itemId), row.quantity);
  const isCandidate = [...candidates.productListings, ...candidates.fallbackListings].some((l) => l.id === listingId);
  if (typeof listingId !== 'number' || !isCandidate) {
    throw new InvalidTripChoiceError(`Listing ${String(listingId)} is not an option for Item ${itemId}`);
  }
  db.prepare('INSERT OR IGNORE INTO trip_rejected_options (trip_id, item_id, listing_id) VALUES (?, ?, ?)').run(
    tripId,
    itemId,
    listingId,
  );
  return getTrip(db, tripId, now);
}

/** Takes back a rejection: the option is offered again. */
export function restoreOption(db: Database, tripId: number, itemId: number, listingId: number, now: Date): TripView {
  draftTripItemRow(db, tripId, itemId);
  db.prepare('DELETE FROM trip_rejected_options WHERE trip_id = ? AND item_id = ? AND listing_id = ?').run(
    tripId,
    itemId,
    listingId,
  );
  return getTrip(db, tripId, now);
}

/** Excludes a Store for this Trip only: every Item is replanned without it. */
export function excludeStore(db: Database, tripId: number, store: unknown, now: Date): TripView {
  draftTrip(db, tripId);
  if (typeof store !== 'string' || !isStoreCode(store)) throw new InvalidTripChoiceError(`No Store ${String(store)}`);
  db.prepare('INSERT OR IGNORE INTO trip_excluded_stores (trip_id, store) VALUES (?, ?)').run(tripId, store);
  return getTrip(db, tripId, now);
}

/** Takes back a Store exclusion. */
export function includeStore(db: Database, tripId: number, store: string, now: Date): TripView {
  draftTrip(db, tripId);
  db.prepare('DELETE FROM trip_excluded_stores WHERE trip_id = ? AND store = ?').run(tripId, store);
  return getTrip(db, tripId, now);
}

function draftTrip(db: Database, tripId: number): TripRow {
  const trip = db.prepare('SELECT id, status, created_at, confirmed_at, closed_at FROM trips WHERE id = ?').get(tripId) as
    | TripRow
    | undefined;
  if (!trip) throw new UnknownTripError(`No Trip ${tripId}`);
  if (trip.status !== 'draft') throw new TripNotDraftError(`Trip ${tripId} is already ${trip.status}`);
  return trip;
}

function draftTripItemRow(db: Database, tripId: number, itemId: number): TripItemRow {
  draftTrip(db, tripId);
  const row = tripItemRows(db, tripId).find((r) => r.item_id === itemId);
  if (!row) throw new UnknownTripItemError(`Item ${itemId} is not on Trip ${tripId}`);
  return row;
}

/** The most recently created Trip, draft or not. */
export function latestTrip(db: Database, now: Date): TripView {
  const row = db.prepare('SELECT MAX(id) AS id FROM trips').get() as { id: number | null };
  if (row.id === null) throw new UnknownTripError('No Trip yet');
  return getTrip(db, row.id, now);
}

/** `now` decides which hand-entered prices are shown as stale. */
export function getTrip(db: Database, tripId: number, now: Date): TripView {
  const trip = db
    .prepare('SELECT id, status, created_at, confirmed_at, closed_at FROM trips WHERE id = ?')
    .get(tripId) as
    | TripRow
    | undefined;
  if (!trip) throw new UnknownTripError(`No Trip ${tripId}`);
  const rows = tripItemRows(db, tripId);
  const choices = tripChoices(db, tripId);
  const assignments = trip.status === 'draft' ? planDraft(db, rows, choices) : frozenAssignments(db, rows);
  return { ...toTripView(db, trip, rows, assignments, now), ...choices.view };
}

interface TripRow {
  id: number;
  status: TripStatus;
  created_at: string;
  confirmed_at: string | null;
  closed_at: string | null;
}

interface TripItemRow {
  item_id: number;
  quantity: number;
  listing_id: number | null;
  product: Option['product'] | null;
  reason: AssignmentReason | null;
  price_cents: number | null;
  effective_price_cents: number | null;
  ticked_at: string | null;
}

function tripItemRows(db: Database, tripId: number): TripItemRow[] {
  return db
    .prepare(
      `SELECT item_id, quantity, listing_id, product, reason, price_cents, effective_price_cents, ticked_at
       FROM trip_items WHERE trip_id = ? ORDER BY id`,
    )
    .all(tripId) as unknown as TripItemRow[];
}

/** The Trip-scoped choices made during Validation (#19): rejected options and excluded Stores. */
interface TripChoices {
  view: Pick<TripView, 'rejectedOptions' | 'excludedStores'>;
}

function tripChoices(db: Database, tripId: number): TripChoices {
  const rejectedOptions = (
    db
      .prepare(
        `SELECT r.item_id, r.listing_id, l.name, l.store, s.name AS store_name
         FROM trip_rejected_options r
         JOIN listings l ON l.id = r.listing_id
         JOIN stores s ON s.code = l.store
         WHERE r.trip_id = ? ORDER BY r.rowid`,
      )
      .all(tripId) as Array<{ item_id: number; listing_id: number; name: string; store: StoreCode; store_name: string }>
  ).map((r) => ({ itemId: r.item_id, listingId: r.listing_id, store: { code: r.store, name: r.store_name }, name: r.name }));
  const excluded = db
    .prepare(
      'SELECT s.code, s.name FROM trip_excluded_stores e JOIN stores s ON s.code = e.store WHERE e.trip_id = ?',
    )
    .all(tripId) as Array<{ code: StoreCode; name: string }>;
  const excludedStores = STORE_CODES.flatMap((code) => excluded.filter((s) => s.code === code));
  return { view: { rejectedOptions, excludedStores } };
}

/**
 * Runs the comparison engine over the Trip's Items at current prices and current settings,
 * honouring the Trip's choices.
 */
function planDraft(db: Database, rows: readonly TripItemRow[], choices: TripChoices): Assignment[] {
  const { rejectedOptions, excludedStores } = choices.view;
  const items = rows.map((row) => ({
    ...toEngineItem(db, itemOf(db, row.item_id), row.quantity),
    rejectedListingIds: rejectedOptions.filter((r) => r.itemId === row.item_id).map((r) => r.listingId),
  }));
  const { moveThresholdCents, storeCap } = getSettings(db);
  return planTrip({
    items,
    rules: { moveThresholdCents, storeCap },
    excludedStores: excludedStores.map((s) => s.code),
  }).assignments;
}

/**
 * What the engine needs to know about an Item: the Listings it may be bought as. A Store brand
 * item is never compared, so only its own Listing counts, at its own Store, and only while sold.
 */
function toEngineItem(db: Database, item: Item, quantity: number): EngineItem {
  if (item.kind === 'store_brand') {
    const ownListing = productListings(db, item.listing.listingId).filter(
      (listing) => listing.id === item.listing.listingId && listing.store.code === item.store.code,
    );
    return { itemId: item.id, kind: item.kind, quantity, productListings: ownListing, fallbackListings: [] };
  }
  return {
    itemId: item.id,
    kind: item.kind,
    quantity,
    productListings: productListings(db, item.product.listingId),
    fallbackListings: item.fallback ? productListings(db, item.fallback.listingId) : [],
  };
}

/** The name the shopper knows the Item by. */
function itemName(item: Item): string {
  return item.kind === 'store_brand' ? item.listing.name : item.product.name;
}

/** The Listings the live refresh should update: every Listing the engine may compare for the Items. */
function listingRefsOf(db: Database, items: readonly Item[]): ListingRef[] {
  return items.flatMap((item) =>
    toEngineItem(db, item, item.quantity)
      // A hand-entered price has no source to refresh it from.
      .productListings.filter((listing) => !listing.handEntered)
      .map((listing) => ({ store: listing.store.code, storeListingId: listing.storeListingId })),
  );
}

/** A confirmed Trip's assignments, as frozen on confirmation. */
function frozenAssignments(db: Database, rows: readonly TripItemRow[]): Assignment[] {
  return rows.map((row): Assignment => {
    const listing = row.listing_id === null ? undefined : findListingById(db, row.listing_id);
    if (!listing || row.price_cents === null || row.effective_price_cents === null || !row.product) {
      return { itemId: row.item_id, status: 'not_matched' };
    }
    const option: Option = {
      listing: atPrice(listing, row.price_cents),
      product: row.product,
      effectivePriceCents: row.effective_price_cents,
    };
    return { itemId: row.item_id, status: 'assigned', option, reason: row.reason ?? 'cheapest', options: [option] };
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
  now: Date,
): Omit<TripView, 'rejectedOptions' | 'excludedStores'> {
  const items: TripItemView[] = [];
  const notMatched: NotMatchedView[] = [];
  rows.forEach((row, index) => {
    const assignment = assignments[index]!;
    const base = { itemId: row.item_id, name: itemName(itemOf(db, row.item_id)), quantity: row.quantity };
    if (assignment.status === 'not_matched') notMatched.push(base);
    else {
      items.push({
        ...base,
        best: toOptionView(assignment.option, now),
        reason: assignment.reason,
        options: assignment.options.map((option) => toOptionView(option, now)),
      });
    }
  });
  const tickedAt = new Map(rows.map((row) => [row.item_id, row.ticked_at]));
  const storeLists = trip.status === 'draft' ? [] : toStoreLists(items, tickedAt);
  return {
    id: trip.id,
    status: trip.status,
    createdAt: trip.created_at,
    confirmedAt: trip.confirmed_at,
    closedAt: trip.closed_at,
    items,
    notMatched,
    storeLists,
    totalCents: sum(items.map((item) => item.best.effectivePriceCents)),
  };
}

/** Store lists in the fixed Store order, each with its Items in List order. */
function toStoreLists(items: readonly TripItemView[], tickedAt: ReadonlyMap<number, string | null>): StoreListView[] {
  const byStore = new Map<StoreCode, StoreListView>();
  for (const item of items) {
    const { store } = item.best;
    const list = byStore.get(store.code) ?? { store, items: [], totalCents: 0 };
    const ticked = tickedAt.get(item.itemId) ?? null;
    list.items.push({
      itemId: item.itemId,
      name: item.name,
      quantity: item.quantity,
      option: item.best,
      ticked: ticked !== null,
      tickedAt: ticked,
    });
    list.totalCents += item.best.effectivePriceCents;
    byStore.set(store.code, list);
  }
  return STORE_CODES.flatMap((code) => byStore.get(code) ?? []);
}

function toOptionView(option: Option, now: Date): OptionView {
  const { listing } = option;
  return {
    listingId: listing.id,
    store: listing.store,
    name: listing.name,
    packSize: listing.packSize,
    unitPrice: listing.unitPrice,
    comparable: listing.comparable,
    priceCents: listing.priceCents,
    effectivePriceCents: option.effectivePriceCents,
    product: option.product,
    url: listing.url,
    handEntered: listing.handEntered,
    stale: isStale(listing, now),
  };
}

function itemOf(db: Database, itemId: number): Item {
  const item = findItem(db, itemId);
  if (!item) throw new Error(`Trip refers to missing Item ${itemId}`);
  return item;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}
