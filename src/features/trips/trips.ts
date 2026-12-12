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
import { listingsOfProduct, otherPackSizeListings, productListings, withHandPrice } from '../catalogue/products.ts';
import { atComparisonPrice, type PricesView, pricesView, usedPriceIsStale, withUsedPrice } from '../catalogue/parallel-prices.ts';
import { allStores, findListingById, type Listing } from '../catalogue/listings.ts';
import { householdDay, usualPriceCents } from '../catalogue/price-history.ts';
import { type BrokenConnector, brokenConnectors } from '../connector-status/connector-status.ts';
import { unitPrice, type PackSize, type UnitPrice } from '../catalogue/pack-size.ts';
import { rejectedSuggestions, rememberRejectedSuggestion } from '../list/rejected-suggestions.ts';
import { chosenListing, findItem, type Item, ItemOnTripError, listItems, setPicked, UnknownItemError } from '../list/running-list.ts';
import { type Offer, runningOffersByListing } from '../offers/offers.ts';
import { getSettings } from '../settings/settings.ts';
import {
  type Assignment,
  type AssignmentReason,
  type EngineItem,
  type EstablishedTrip,
  type NotMatchedReason,
  type Option,
  planTrip,
} from './comparison-engine.ts';
import { checkPrices, listPriceCheckBudget } from './price-check.ts';
import { openTripId } from './open-trip.ts';
import { type PriceStatus, priceStatus } from './price-status.ts';
import { multibuyQuantity, type Suggestion, type SuggestionKind, upsizedProductId } from './suggestions.ts';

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
  /** The price compared is the one the shopper typed in (#21, #33); there is no source to refresh it from. */
  handEntered: boolean;
  /** The price compared is more than 14 days old. It is still compared, but shown as stale. */
  stale: boolean;
  /** Both prices of the Listing, each with its date and stale flag; `priceCents` is the freshest non-stale one (#33). */
  prices: PricesView;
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
   * Why: no Store sells it now (`no_listing`), the Stores that sell it are excluded for this Trip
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
export function pickedItems(db: Database): Item[] {
  const items = listItems(db);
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
  const items = pickedItems(deps.db);
  const openId = openTripId(deps.db);
  if (openId !== undefined && tripRow(deps.db, openId).status === 'confirmed') {
    return extendTrip(deps, openId, { add: items });
  }

  try {
    await checkPrices(deps, listingRefsOf(deps.db, items));
  } catch (error) {
    console.warn(`Price check failed, using the last known prices: ${(error as Error).message}`);
  }

  const tripId = transaction(deps.db, () => {
    const id =
      openId ??
      Number(
        deps.db.prepare("INSERT INTO trips (status, created_at) VALUES ('draft', ?)").run(deps.clock.now().toISOString())
          .lastInsertRowid,
      );
    const insert = deps.db.prepare('INSERT INTO trip_items (trip_id, item_id, quantity, list_quantity) VALUES (?, ?, ?, ?)');
    for (const item of items) {
      insert.run(id, item.id, item.quantity, item.quantity);
      setPicked(deps.db, item.id, false);
    }
    return id;
  });
  return getTrip(deps.db, tripId, deps.clock.now());
}

/**
 * Confirms a draft Trip: each Item's assignment is frozen at today's prices, and the Trip's
 * Store lists are made from it. The Items stay on the List until the Trip is closed (#17, #34).
 */
export function confirmTrip(db: Database, clock: Clock, tripId: number): TripView {
  const trip = getTrip(db, tripId, clock.now());
  if (trip.status !== 'draft') throw new TripNotDraftError(`Trip ${tripId} is already ${trip.status}`);

  transaction(db, () => {
    freezeAssignments(db, tripId, trip.items);
    db.prepare("UPDATE trips SET status = 'confirmed', confirmed_at = ? WHERE id = ?").run(
      clock.now().toISOString(),
      tripId,
    );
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
export function rejectOption(db: Database, tripId: number, itemId: number, listingId: unknown, now: Date): TripView {
  const row = draftTripItemRow(db, tripId, itemId);
  const accepted = tripChoices(db, tripId).accepted.get(itemId) ?? [];
  const candidates = withSuggestionInputs(db, toEngineItem(db, itemOf(db, itemId), row.quantity), accepted);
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

/**
 * Accepts a suggestion for this Trip only. An Upsize suggestion swaps the Product compared (see
 * `withSuggestionInputs`); a multi-buy Offer suggestion raises the Trip's quantity of the Item.
 */
export function acceptSuggestion(
  db: Database,
  tripId: number,
  itemId: number,
  suggestionId: string,
  now: Date,
): TripView {
  offeredSuggestion(db, tripId, itemId, suggestionId, now);
  transaction(db, () => {
    db.prepare('INSERT INTO trip_accepted_suggestions (trip_id, item_id, suggestion_id) VALUES (?, ?, ?)').run(
      tripId,
      itemId,
      suggestionId,
    );
    const quantity = multibuyQuantity(suggestionId);
    if (quantity !== undefined) {
      db.prepare('UPDATE trip_items SET quantity = ? WHERE trip_id = ? AND item_id = ?').run(quantity, tripId, itemId);
    }
  });
  return getTrip(db, tripId, now);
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

/** `now` decides which hand-entered prices are shown as stale, and which Offers a draft runs with. */
export function getTrip(db: Database, tripId: number, now: Date): TripView {
  const trip = db
    .prepare('SELECT id, status, created_at, confirmed_at, closed_at FROM trips WHERE id = ?')
    .get(tripId) as
    | TripRow
    | undefined;
  if (!trip) throw new UnknownTripError(`No Trip ${tripId}`);
  const rows = tripItemRows(db, tripId);
  const choices = tripChoices(db, tripId);
  const assignments = trip.status === 'draft' ? planDraft(db, rows, choices, now) : frozenAssignments(db, rows);
  const broken = brokenConnectors(db);
  const priceFrom = trip.status === 'draft' ? lastKnownPriceDays(broken) : frozenPriceDays(rows);
  return {
    ...toTripView(db, trip, rows, assignments, choices.accepted, now, priceFrom),
    ...choices.view,
    brokenConnectors: broken,
  };
}

/** At a broken Store, each price is the last known one, from the day it was last seen. */
function lastKnownPriceDays(broken: readonly BrokenConnector[]): PriceFrom {
  const stores = new Set(broken.map((b) => b.store.code));
  return (listing) =>
    stores.has(listing.store.code) && listing.usedPrice === 'fetched' ? householdDay(new Date(listing.updatedAt)) : null;
}

/** A confirmed Trip keeps the labels its prices had on confirmation. */
function frozenPriceDays(rows: readonly TripItemRow[]): PriceFrom {
  const byListing = new Map(rows.map((row) => [row.listing_id, row.price_from]));
  return (listing) => byListing.get(listing.id) ?? null;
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
  /** The List's quantity the Trip last took; NULL on rows from before #34 (then the Trip's quantity). */
  list_quantity: number | null;
}

function tripItemRows(db: Database, tripId: number): TripItemRow[] {
  return db
    .prepare(
      `SELECT item_id, quantity, listing_id, store, product, reason, price_cents, effective_price_cents, offer, price_from, ticked_at,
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
  rows: readonly TripItemRow[],
  choices: TripChoices,
  now: Date,
  established?: EstablishedTrip,
): Assignment[] {
  const { rejectedOptions, excludedStores } = choices.view;
  const items = rows.map((row) => ({
    ...atComparisonPrices(
      withSuggestionInputs(
        db,
        toEngineItem(db, itemOf(db, row.item_id), row.quantity),
        choices.accepted.get(row.item_id) ?? [],
      ),
      now,
    ),
    rejectedListingIds: rejectedOptions.filter((r) => r.itemId === row.item_id).map((r) => r.listingId),
  }));
  const { moveThresholdCents, storeCap } = getSettings(db);
  return planTrip({
    items,
    rules: { moveThresholdCents, storeCap },
    excludedStores: excludedStores.map((s) => s.code),
    offers: runningOffersByListing(db, now),
    established,
  }).assignments;
}

/** Each Listing of the Item priced with the one of its prices to compare: the freshest non-stale one (#33). */
function atComparisonPrices(item: EngineItem, now: Date): EngineItem {
  const priced = (listings: readonly Listing[] | undefined) => listings?.map((l) => atComparisonPrice(l, now));
  return {
    ...item,
    productListings: priced(item.productListings)!,
    fallbackListings: priced(item.fallbackListings)!,
    otherPackSizeListings: priced(item.otherPackSizeListings),
  };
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
    const upsized = productId === undefined ? [] : listingsOfProduct(db, productId);
    if (upsized.length > 0) productListings = upsized;
  }
  const productId = productListings[0]?.productId ?? null;
  return {
    ...item,
    productListings,
    otherPackSizeListings: productId === null ? [] : otherPackSizeListings(db, productId),
    rejectedSuggestions: rejectedSuggestions(db, item.itemId),
  };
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
  return chosenListing(item).name;
}

/**
 * The Listings a Price check of these Items asks about: those of each Item's Product and fallback Product,
 * and the other Pack sizes of the good, which Upsize suggestions compare with.
 */
function listingRefsOf(db: Database, items: readonly Item[]): ListingRef[] {
  const listings = items.flatMap((item) => {
    const { productListings, fallbackListings } = toEngineItem(db, item, item.quantity);
    const productId = item.kind === 'product' ? (productListings[0]?.productId ?? null) : null;
    const otherPacks = productId === null ? [] : otherPackSizeListings(db, productId);
    return [...productListings, ...fallbackListings, ...otherPacks];
  });
  const byId = new Map(
    listings
      // A hand-entered price has no source to refresh it from.
      .filter((listing) => !listing.handEntered)
      .map((listing) => [listing.id, { store: listing.store.code, storeListingId: listing.storeListingId }]),
  );
  return [...byId.values()];
}

/** A confirmed Trip's assignments, as frozen on confirmation. */
function frozenAssignments(db: Database, rows: readonly TripItemRow[]): Assignment[] {
  return rows.map((row): Assignment => {
    const found = row.listing_id === null ? undefined : findListingById(db, row.listing_id);
    const listing = found && withHandPrice(db, found);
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
  const { fetched, handEntered } = listing.prices;
  const used = handEntered?.priceCents === priceCents && fetched?.priceCents !== priceCents ? 'hand_entered' : 'fetched';
  return {
    ...withUsedPrice(listing, used),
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

function toSuggestionView(
  suggestion: Suggestion,
  usualPriceOf: UsualPriceOf,
  priceFrom: PriceFrom,
  now: Date,
): SuggestionView {
  const { id, kind, option, quantity, savingsCents } = suggestion;
  return { id, kind, option: toOptionView(option, quantity, usualPriceOf, priceFrom, now), quantity, savingsCents };
}

/** The usual price of one item of a Listing, to judge an option against. */
type UsualPriceOf = (listing: Listing) => number;

/** `quantity` is how many items the option's Effective price buys. */
function toOptionView(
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
    handEntered: listing.usedPrice === 'hand_entered',
    stale: usedPriceIsStale(listing, now),
    prices: pricesView(listing, now),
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

/**
 * How the List shows an Item that is not on the Trip (#66): its best option and Suggestions, from the
 * same comparison engine Validation uses, at the last known prices.
 */
export interface ListComparisonView {
  /** The option Validation would give the Item now: on an open confirmed Trip, as extending it would assign it. */
  best: OptionView;
  /** The cheapest option at any Store, when it is not `best` (only while a confirmed Trip is open); else null. */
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
export function listComparisons(db: Database, now: Date): Map<number, ListComparisonView> {
  const plan = oneItemPlanner(db, now);
  const usualPriceOf: UsualPriceOf = (listing) => usualPriceCents(db, listing.id, now) ?? listing.priceCents;
  const priceFrom = lastKnownPriceDays(brokenConnectors(db));
  const comparisons = new Map<number, ListComparisonView>();
  for (const item of listItems(db)) {
    if (item.onTrip || item.kind !== 'product') continue;
    const assignment = plan(item);
    if (assignment.status !== 'assigned') continue;
    const view = (option: Option) => toOptionView(option, item.quantity, usualPriceOf, priceFrom, now);
    const [cheapest] = assignment.options;
    comparisons.set(item.id, {
      best: view(assignment.option),
      cheapest: cheapest && cheapest.listing.id !== assignment.option.listing.id ? view(cheapest) : null,
      suggestions: assignment.suggestions.map((s) => toSuggestionView(s, usualPriceOf, priceFrom, now)),
    });
  }
  return comparisons;
}

/** The Suggestion is not (or no longer) made for the Item on the List: its Offer ended, or the prices moved. */
export class SuggestionNoLongerHoldsError extends Error {}

/** What taking a Suggestion on the List did. */
export interface TakenSuggestionView {
  /** The Store the Item is bought at on the Trip now. */
  store: { code: StoreCode; name: string };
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
 * is refused, and nothing changes.
 */
export async function takeSuggestion(deps: AppDeps, itemId: number, suggestionId: string): Promise<TakenSuggestionView> {
  const { db, clock } = deps;
  const item = listItemToCompare(db, itemId);
  try {
    await checkPrices(deps, listingRefsOf(db, [item]));
  } catch (error) {
    console.warn(`Price check failed, using the last known prices: ${(error as Error).message}`);
  }
  listSuggestion(db, itemId, suggestionId, clock.now());

  const openId = openTripId(db);
  const confirmed = openId !== undefined && tripRow(db, openId).status === 'confirmed';
  const storesBefore = new Set(
    confirmed ? getTrip(db, openId, clock.now()).storeLists.map((list) => list.store.code) : [],
  );
  const tripId = transaction(db, () => {
    const id =
      openId ??
      Number(db.prepare("INSERT INTO trips (status, created_at) VALUES ('draft', ?)").run(clock.now().toISOString()).lastInsertRowid);
    db.prepare('INSERT INTO trip_items (trip_id, item_id, quantity, list_quantity) VALUES (?, ?, ?, ?)').run(
      id,
      itemId,
      item.quantity,
      item.quantity,
    );
    setPicked(db, itemId, false);
    // A draft plans its Items together: the Suggestion must still be made there.
    if (!confirmed && !getTrip(db, id, clock.now()).items.find((i) => i.itemId === itemId)?.suggestions.some((s) => s.id === suggestionId)) {
      throw new SuggestionNoLongerHoldsError(`The suggestion ${suggestionId} no longer holds on the Trip`);
    }
    db.prepare('INSERT INTO trip_accepted_suggestions (trip_id, item_id, suggestion_id) VALUES (?, ?, ?)').run(id, itemId, suggestionId);
    const quantity = multibuyQuantity(suggestionId);
    if (quantity !== undefined) {
      db.prepare('UPDATE trip_items SET quantity = ? WHERE trip_id = ? AND item_id = ?').run(quantity, id, itemId);
    }
    if (confirmed && planAndFreeze(db, id, new Set([itemId]), clock.now()).length === 0) {
      throw new SuggestionNoLongerHoldsError(`The suggestion ${suggestionId} no longer holds on the Trip`);
    }
    return id;
  });

  const trip = getTrip(db, tripId, clock.now());
  const option = confirmed
    ? trip.storeLists.flatMap((list) => list.items).find((i) => i.itemId === itemId)!.option
    : trip.items.find((i) => i.itemId === itemId)!.best;
  return {
    store: option.store,
    newStoreList: confirmed && !storesBefore.has(option.store.code),
    startedTrip: openId === undefined,
    trip,
  };
}

/** "No thanks" on the List: the Trip's lasting rejection of a Suggestion the List makes for the Item. */
export function rejectListSuggestion(db: Database, clock: Clock, itemId: number, suggestionId: string): void {
  listItemToCompare(db, itemId);
  listSuggestion(db, itemId, suggestionId, clock.now());
  rememberRejectedSuggestion(db, clock, itemId, suggestionId);
}

/** An Item on the List and not on the Trip: the List compares it. */
function listItemToCompare(db: Database, itemId: number): Item {
  const item = listItems(db).find((i) => i.id === itemId);
  if (!item) throw new UnknownItemError(`No Item ${itemId} on the List`);
  if (item.onTrip) throw new ItemOnTripError(`Item ${itemId} is on the Trip: take its Suggestions there`);
  return item;
}

/** The List's Suggestion for the Item, or a refusal when the List is not making it now. */
function listSuggestion(db: Database, itemId: number, suggestionId: string, now: Date): SuggestionView {
  const suggestion = listComparisons(db, now).get(itemId)?.suggestions.find((s) => s.id === suggestionId);
  if (!suggestion) throw new SuggestionNoLongerHoldsError(`The suggestion ${suggestionId} no longer holds for Item ${itemId}`);
  return suggestion;
}

/** Plans one Item, not on the Trip, as Validating it alone now would. */
function oneItemPlanner(db: Database, now: Date): (item: Item) => Assignment {
  const openId = openTripId(db);
  const open = openId === undefined ? undefined : tripRow(db, openId);
  const excludedStores = open ? tripChoices(db, open.id).view.excludedStores.map((s) => s.code) : [];
  const established = open?.status === 'confirmed' ? establishedTrip(tripItemRows(db, open.id)) : undefined;
  const { moveThresholdCents, storeCap } = getSettings(db);
  const offers = runningOffersByListing(db, now);
  return (item) =>
    planTrip({
      items: [atComparisonPrices(withSuggestionInputs(db, toEngineItem(db, item, item.quantity), []), now)],
      rules: { moveThresholdCents, storeCap },
      excludedStores,
      offers,
      established,
    }).assignments[0]!;
}

/** How the List now differs from an open confirmed Trip, for extending it (#34). */
interface TripChanges {
  /** Unticked Trip Items whose List quantity is not the one the Trip took. */
  changed: Array<{ row: TripItemRow; item: Item }>;
  /** Unticked Trip Items to plan again: changed ones, not matched ones, and ones whose frozen Listing no longer fits. */
  replan: TripItemRow[];
  /** Unticked Trip Items no longer on the List. */
  removed: TripItemRow[];
}

function tripChanges(db: Database, tripId: number): TripChanges {
  const rows = tripItemRows(db, tripId);
  const list = new Map(listItems(db).map((item) => [item.id, item]));
  const changes: TripChanges = {
    changed: [],
    replan: [],
    removed: [],
  };
  for (const row of rows) {
    if (row.ticked_at !== null) continue; // a tick is final: ticked Items are never changed
    const item = list.get(row.item_id);
    if (!item) {
      changes.removed.push(row);
      continue;
    }
    const quantityChanged = item.quantity !== (row.list_quantity ?? row.quantity);
    if (quantityChanged) changes.changed.push({ row, item });
    const { productListings, fallbackListings } = toEngineItem(db, item, item.quantity);
    const frozenStillFits = [...productListings, ...fallbackListings].some((l) => l.id === row.listing_id);
    if (quantityChanged || !frozenStillFits) changes.replan.push(row);
  }
  return changes;
}

/**
 * Brings the open confirmed Trip up to the List (#34, see the README) and adds the Items in `add`
 * (Validation's Picked Items, which it unpicks). Existing assignments and ticks stay as frozen.
 * New Items, and unticked Items whose quantity changed or
 * that need another go, are planned by the engine under the Trip's Stores and main Store; Items
 * that left the List unticked drop out.
 */
export async function extendTrip(
  deps: AppDeps,
  tripId: number,
  {
    repriceAll = false,
    add: added = [],
    priceChecked = false,
  }: { repriceAll?: boolean; add?: readonly Item[]; priceChecked?: boolean } = {},
): Promise<TripView> {
  const { db, clock } = deps;
  const trip = getTrip(db, tripId, clock.now());
  if (trip.status !== 'confirmed') throw new TripNotConfirmedError(`Trip ${tripId} is ${trip.status}, not being shopped`);
  const { changed, replan: needed, removed } = tripChanges(db, tripId);
  // The Trip's Price check plans every unticked Item again, so a Trip kept for days is priced as of now.
  const gone = new Set(removed.map((row) => row.item_id));
  const replan = repriceAll
    ? tripItemRows(db, tripId).filter((row) => row.ticked_at === null && !gone.has(row.item_id))
    : needed;
  const toPlan = [...replan.map((row) => itemOf(db, row.item_id)), ...added];
  if (toPlan.length === 0 && removed.length === 0) return trip;

  // The List's Price check has just checked these prices: no need to ask the Stores again.
  if (!priceChecked) {
    try {
      await checkPrices(deps, listingRefsOf(db, toPlan));
    } catch (error) {
      console.warn(`Price check failed, using the last known prices: ${(error as Error).message}`);
    }
  }

  transaction(db, () => {
    for (const row of removed) {
      db.prepare('DELETE FROM trip_items WHERE trip_id = ? AND item_id = ?').run(tripId, row.item_id);
    }
    const unfreeze = db.prepare(
      `UPDATE trip_items SET quantity = ?, list_quantity = ?, listing_id = NULL, store = NULL, product = NULL,
         reason = NULL, price_cents = NULL, effective_price_cents = NULL, offer = NULL, price_from = NULL
       WHERE trip_id = ? AND item_id = ?`,
    );
    for (const row of replan) {
      const item = itemOf(db, row.item_id);
      unfreeze.run(item.quantity, item.quantity, tripId, row.item_id);
    }
    for (const { item } of changed) {
      db.prepare('DELETE FROM trip_accepted_suggestions WHERE trip_id = ? AND item_id = ?').run(tripId, item.id);
    }
    const insert = db.prepare('INSERT INTO trip_items (trip_id, item_id, quantity, list_quantity) VALUES (?, ?, ?, ?)');
    for (const item of added) {
      insert.run(tripId, item.id, item.quantity, item.quantity);
      setPicked(db, item.id, false);
    }

    planAndFreeze(db, tripId, new Set(toPlan.map((item) => item.id)), clock.now());
  });
  return getTrip(db, tripId, clock.now());
}

/**
 * Plans these Items of a confirmed Trip under its Stores and main Store (read from its other Items)
 * and freezes their assignments. Returns the Items that were assigned; the rest are not matched.
 */
function planAndFreeze(db: Database, tripId: number, ids: ReadonlySet<number>, now: Date): TripItemView[] {
  const rows = tripItemRows(db, tripId);
  const planned = rows.filter((row) => ids.has(row.item_id));
  const established = establishedTrip(rows.filter((row) => !ids.has(row.item_id)));
  const choices = tripChoices(db, tripId);
  const assignments = planDraft(db, planned, choices, now, established);
  const asDraft: TripRow = { ...tripRow(db, tripId), status: 'draft', confirmed_at: null };
  const priceFrom = lastKnownPriceDays(brokenConnectors(db));
  const view = toTripView(db, asDraft, planned, assignments, choices.accepted, now, priceFrom);
  freezeAssignments(db, tripId, view.items);
  return view.items;
}

/**
 * The Trip's Price check ("Check prices" on the Trip page; the shopper may shop tomorrow, not today):
 * checks the prices and Offers of its unticked Items, then plans them again. A draft is replanned from the new
 * prices as it is shown. Ticked Items keep what they were ticked as; the Store lists keep their Stores.
 */
export async function checkTripPrices(deps: AppDeps, tripId: number): Promise<TripView> {
  const trip = getTrip(deps.db, tripId, deps.clock.now());
  if (trip.status === 'closed') throw new TripNotConfirmedError(`Trip ${tripId} is closed`);
  if (trip.status === 'confirmed') return extendTrip(deps, tripId, { repriceAll: true });
  const items = tripItemRows(deps.db, tripId).map((row) => itemOf(deps.db, row.item_id));
  await checkPrices(deps, listingRefsOf(deps.db, items));
  return getTrip(deps.db, tripId, deps.clock.now());
}

/** What the List's Price check did (#68). */
export interface ListPriceCheckView {
  /** When it ran (ISO 8601). */
  checkedAt: string;
  /** The open Trip and how many of its Items changed (moved Store or changed Effective price); null with no Trip open. */
  trip: { id: number; changedItems: number } | null;
  /** For each Store with a Connector, how many Listings were checked and how many keep their last known prices. */
  stores: Array<{ store: { code: StoreCode; name: string }; checked: number; unchecked: number }>;
}

/**
 * "Check prices" on the List (#68): a Price check of every Item's Listings, Picked or not, on the
 * Trip or not, with the List's growing time budget. Picked Items and Items on the Trip go first, so
 * they are the most current when a Store runs out of time.
 */
export async function checkListPrices(deps: AppDeps): Promise<ListPriceCheckView> {
  const { db, clock } = deps;
  const items = listItems(db);
  const first = items.filter((item) => item.picked || item.onTrip);
  const rest = items.filter((item) => !item.picked && !item.onTrip);
  const openId = openTripId(db);
  const before = openId === undefined ? undefined : tripOptions(getTrip(db, openId, clock.now()));
  const checks = await checkPrices(deps, listingRefsOf(db, [...first, ...rest]), { budget: listPriceCheckBudget });

  let trip: ListPriceCheckView['trip'] = null;
  if (openId !== undefined && before) {
    // A draft is planned from the new prices as it is shown; a confirmed Trip is replanned now.
    if (tripRow(db, openId).status === 'confirmed') await extendTrip(deps, openId, { repriceAll: true, priceChecked: true });
    const after = tripOptions(getTrip(db, openId, clock.now()));
    const ids = new Set([...before.keys(), ...after.keys()]);
    trip = { id: openId, changedItems: [...ids].filter((id) => before.get(id) !== after.get(id)).length };
  }
  const storeNames = new Map(allStores(db).map((store) => [store.code, store]));
  return {
    checkedAt: clock.now().toISOString(),
    trip,
    stores: checks.map(({ store, checked, unchecked }) => ({ store: storeNames.get(store)!, checked, unchecked })),
  };
}

/** Each Item on the Trip by id: the Store it is bought at and its Effective price, or 'not matched'. */
function tripOptions(trip: TripView): Map<number, string> {
  return new Map([
    ...trip.items.map((item): [number, string] => [item.itemId, `${item.best.store.code} ${item.best.effectivePriceCents}`]),
    ...trip.notMatched.map((item): [number, string] => [item.itemId, 'not matched']),
  ]);
}

/**
 * The List's quantity of an Item on the open Trip is its quantity on the Trip. A draft takes it as
 * it is; a confirmed Trip plans the Item again at the new quantity. A ticked Item is bought and
 * keeps the quantity it was ticked with.
 */
export async function syncQuantityToOpenTrip(deps: AppDeps, itemId: number): Promise<void> {
  const { db } = deps;
  const tripId = openTripId(db);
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
export function dropFromOpenTrip(db: Database, itemId: number): void {
  const tripId = openTripId(db);
  if (tripId === undefined) return;
  db.prepare('DELETE FROM trip_items WHERE trip_id = ? AND item_id = ? AND ticked_at IS NULL').run(tripId, itemId);
}

/** How many of these Items are on the open Trip unticked, so would leave it if removed from the List. */
export function countLeavingOpenTrip(db: Database, itemIds: readonly number[]): number {
  const tripId = openTripId(db);
  if (tripId === undefined || itemIds.length === 0) return 0;
  const rows = db.prepare('SELECT item_id FROM trip_items WHERE trip_id = ? AND ticked_at IS NULL').all(tripId) as Array<{
    item_id: number;
  }>;
  const leaving = new Set(itemIds);
  return rows.filter((row) => leaving.has(row.item_id)).length;
}

function tripRow(db: Database, tripId: number): TripRow {
  return db.prepare('SELECT id, status, created_at, confirmed_at, closed_at FROM trips WHERE id = ?').get(tripId) as unknown as TripRow;
}

/**
 * The Stores a confirmed Trip already uses, and its main Store, read from the frozen rows: an Item
 * kept at the main Store has reason 'cheapest', 'move_threshold' or 'store_cap'. Without such an
 * Item (all Store brand or moved) the Store with the most Items is the main one.
 */
function establishedTrip(frozen: readonly TripItemRow[]): EstablishedTrip | undefined {
  const bought = frozen.filter((row) => row.store !== null);
  if (bought.length === 0) return undefined;
  const stores = STORE_CODES.filter((code) => bought.some((row) => row.store === code));
  const atMain = bought.find((row) => row.reason === 'cheapest' || row.reason === 'move_threshold' || row.reason === 'store_cap');
  const count = (code: StoreCode) => bought.filter((row) => row.store === code).length;
  const main = atMain?.store ?? [...stores].sort((a, b) => count(b) - count(a))[0]!;
  return { stores, main };
}
