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
import { STORE_CODES, type StoreCode } from '../../stores.ts';
import { productListings } from '../catalogue/products.ts';
import { findListingById, type Listing } from '../catalogue/listings.ts';
import { unitPrice, type PackSize, type UnitPrice } from '../catalogue/pack-size.ts';
import { findItem, type Item, listItems } from '../list/running-list.ts';
import { type Offer, runningOffersByListing } from '../offers/offers.ts';
import { type Assignment, type AssignmentReason, type EngineItem, type Option, planTrip } from './comparison-engine.ts';
import { refreshListingsLive } from './live-refresh.ts';

export type TripStatus = 'draft' | 'confirmed';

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
  /** The Offer included in the Effective price, or null. */
  offer: OfferView | null;
  url: string;
}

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
}

/** An Item no Store sells now: the shopper is asked for a substitute. */
export interface NotMatchedView {
  itemId: number;
  name: string;
  quantity: number;
}

export interface StoreListView {
  store: { code: StoreCode; name: string };
  items: Array<{ itemId: number; name: string; quantity: number; option: OptionView }>;
  totalCents: number;
}

export interface TripView {
  id: number;
  status: TripStatus;
  createdAt: string;
  confirmedAt: string | null;
  items: TripItemView[];
  notMatched: NotMatchedView[];
  /** One per Store with something to buy there. Empty until the Trip is confirmed. */
  storeLists: StoreListView[];
  totalCents: number;
}

export class EmptyListError extends Error {}
export class UnknownTripError extends Error {}
export class TripNotDraftError extends Error {}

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
  return getTrip(deps.db, deps.clock, tripId);
}

/**
 * Confirms a draft Trip: each Item's assignment is frozen at today's prices, and the Trip's
 * Store lists are made from it. The Items stay on the List until bought (#17 closes the Trip).
 */
export function confirmTrip(db: Database, clock: Clock, tripId: number): TripView {
  const trip = getTrip(db, clock, tripId);
  if (trip.status !== 'draft') throw new TripNotDraftError(`Trip ${tripId} is already ${trip.status}`);

  transaction(db, () => {
    const freeze = db.prepare(
      `UPDATE trip_items
       SET listing_id = ?, store = ?, product = ?, reason = ?, price_cents = ?, effective_price_cents = ?, offer = ?
       WHERE trip_id = ? AND item_id = ?`,
    );
    for (const { itemId, best, reason } of trip.items) {
      const { listingId, store, product, priceCents, effectivePriceCents, offer } = best;
      const frozenOffer = offer ? JSON.stringify(offer) : null;
      freeze.run(listingId, store.code, product, reason, priceCents, effectivePriceCents, frozenOffer, tripId, itemId);
    }
    db.prepare("UPDATE trips SET status = 'confirmed', confirmed_at = ? WHERE id = ?").run(
      clock.now().toISOString(),
      tripId,
    );
  });
  return getTrip(db, clock, tripId);
}

/** The most recently created Trip, draft or not. */
export function latestTrip(db: Database, clock: Clock): TripView {
  const row = db.prepare('SELECT MAX(id) AS id FROM trips').get() as { id: number | null };
  if (row.id === null) throw new UnknownTripError('No Trip yet');
  return getTrip(db, clock, row.id);
}

/** A draft is planned at today's prices and Offers (by the clock); a confirmed Trip is frozen. */
export function getTrip(db: Database, clock: Clock, tripId: number): TripView {
  const trip = db.prepare('SELECT id, status, created_at, confirmed_at FROM trips WHERE id = ?').get(tripId) as
    | TripRow
    | undefined;
  if (!trip) throw new UnknownTripError(`No Trip ${tripId}`);
  const rows = tripItemRows(db, tripId);
  const assignments = trip.status === 'draft' ? planDraft(db, clock, rows) : frozenAssignments(db, rows);
  return toTripView(db, trip, rows, assignments);
}

interface TripRow {
  id: number;
  status: TripStatus;
  created_at: string;
  confirmed_at: string | null;
}

interface TripItemRow {
  item_id: number;
  quantity: number;
  listing_id: number | null;
  product: Option['product'] | null;
  reason: AssignmentReason | null;
  price_cents: number | null;
  effective_price_cents: number | null;
  /** The frozen OfferView as JSON. */
  offer: string | null;
}

function tripItemRows(db: Database, tripId: number): TripItemRow[] {
  return db
    .prepare(
      `SELECT item_id, quantity, listing_id, product, reason, price_cents, effective_price_cents, offer
       FROM trip_items WHERE trip_id = ? ORDER BY id`,
    )
    .all(tripId) as unknown as TripItemRow[];
}

/** Runs the comparison engine over the Trip's Items at current prices and today's Offers. */
function planDraft(db: Database, clock: Clock, rows: readonly TripItemRow[]): Assignment[] {
  const items = rows.map((row) => toEngineItem(db, itemOf(db, row.item_id), row.quantity));
  return planTrip({ items, offers: runningOffersByListing(db, clock) }).assignments;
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
      .productListings.map((listing) => ({ store: listing.store.code, storeListingId: listing.storeListingId })),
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
      offer: row.offer ? { listingId: listing.id, ...(JSON.parse(row.offer) as OfferView) } : null,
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
): TripView {
  const items: TripItemView[] = [];
  const notMatched: NotMatchedView[] = [];
  rows.forEach((row, index) => {
    const assignment = assignments[index]!;
    const base = { itemId: row.item_id, name: itemName(itemOf(db, row.item_id)), quantity: row.quantity };
    if (assignment.status === 'not_matched') notMatched.push(base);
    else {
      items.push({
        ...base,
        best: toOptionView(assignment.option),
        reason: assignment.reason,
        options: assignment.options.map(toOptionView),
      });
    }
  });
  const storeLists = trip.status === 'draft' ? [] : toStoreLists(items);
  return {
    id: trip.id,
    status: trip.status,
    createdAt: trip.created_at,
    confirmedAt: trip.confirmed_at,
    items,
    notMatched,
    storeLists,
    totalCents: sum(items.map((item) => item.best.effectivePriceCents)),
  };
}

/** Store lists in the fixed Store order, each with its Items in List order. */
function toStoreLists(items: readonly TripItemView[]): StoreListView[] {
  const byStore = new Map<StoreCode, StoreListView>();
  for (const item of items) {
    const { store } = item.best;
    const list = byStore.get(store.code) ?? { store, items: [], totalCents: 0 };
    list.items.push({ itemId: item.itemId, name: item.name, quantity: item.quantity, option: item.best });
    list.totalCents += item.best.effectivePriceCents;
    byStore.set(store.code, list);
  }
  return STORE_CODES.flatMap((code) => byStore.get(code) ?? []);
}

function toOptionView(option: Option): OptionView {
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
    offer: option.offer ? toOfferView(option.offer) : null,
    url: listing.url,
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
