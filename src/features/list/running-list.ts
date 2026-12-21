/**
 * A Household's running List (GLOSSARY: List, Item): each Household has exactly one (ADR-0011).
 * Items are found by id only after the route has checked they are the current Household's (the
 * ones that list, add or change the whole List take the Household). Removed Items are kept (removed_at) but are no longer on the List.
 */
import type { Clock } from '../../clock.ts';
import { type Database, transaction } from '../../db/database.ts';
import { effectiveListingIds } from '../catalogue/effective-products.ts';
import { findListingById, isStoreListing, type Listing } from '../catalogue/listings.ts';
import { isSoldNow } from '../catalogue/products.ts';
import { isStoreBrand } from '../catalogue/store-brand.ts';
import { itemIdsOnOpenTrip } from '../trips/open-trip.ts';
import { carryRejectedSuggestions, rejectedSuggestions } from './rejected-suggestions.ts';

/**
 * A Product as an Item refers to it: the Listing the shopper picked, which `listingId`
 * identifies. Its Product (GLOSSARY) is that Listing's `productId` (Matching links Listings into
 * Products), so other Stores' Listings of it are found through that.
 */
export interface ProductRef {
  listingId: number;
  name: string;
  sizeText: string;
  /** Parsed Pack size; null when the size can't be read reliably. */
  packSize: Listing['packSize'];
  store: Listing['store'];
  priceCents: number;
  url: string;
}

/** An Item for a chosen Product, compared across Stores. */
export interface ProductItem {
  id: number;
  kind: 'product';
  product: ProductRef;
  /** What to buy if `product` isn't available, e.g. 1 L if 1.5 L isn't; null when none is set. */
  fallback: ProductRef | null;
  quantity: number;
  /** Picked (GLOSSARY): Validation takes it onto the Trip, then unpicks it. */
  picked: boolean;
  /** The Item is on the open Trip (draft or confirmed): the List shows "on the Trip" and it cannot be Picked. */
  onTrip: boolean;
  /** When the Item was put on the List (ISO 8601). */
  addedAt: string;
  /** How many suggestions (e.g. Upsize) the shopper rejected for it; reset in the Item's settings. */
  rejectedSuggestions: number;
}

/**
 * A Store brand item (GLOSSARY): a Store's own-label Listing, pinned to that Store and never
 * compared, so it carries its `listing` and `store` rather than a Product.
 */
export interface StoreBrandItem {
  id: number;
  kind: 'store_brand';
  store: Listing['store'];
  listing: ProductRef;
  quantity: number;
  /** Picked (GLOSSARY): Validation takes it onto the Trip, then unpicks it. */
  picked: boolean;
  /** The Item is on the open Trip (draft or confirmed): the List shows "on the Trip" and it cannot be Picked. */
  onTrip: boolean;
  /** When the Item was put on the List (ISO 8601). */
  addedAt: string;
  /** How many suggestions the shopper rejected for it; reset in the Item's settings. */
  rejectedSuggestions: number;
}

/** Discriminated on `kind`. */
export type Item = ProductItem | StoreBrandItem;
export type ItemKind = Item['kind'];

/** The Listing the Item was picked as: a Product item's chosen Listing, or a Store brand item's own. */
export function chosenListing(item: Item): ProductRef {
  return item.kind === 'store_brand' ? item.listing : item.product;
}

export const MAX_QUANTITY = 99;

export class UnknownProductError extends Error {}
/** The request contradicts what the Item or Listing is (e.g. a Store brand Listing as a Product). */
export class InvalidItemError extends Error {}
export class UnknownItemError extends Error {}
/** The Item is on the open Trip, so it cannot be Picked until it is off the Trip. */
export class ItemOnTripError extends Error {}

interface ItemRow {
  id: number;
  kind: ItemKind;
  listing_id: number;
  fallback_listing_id: number | null;
  quantity: number;
  picked: number;
  added_at: string;
  household_id: number;
}

const ITEM_COLUMNS = 'id, household_id, kind, listing_id, fallback_listing_id, quantity, picked, added_at';

/** The Items on the Household's List, oldest first. */
export function listItems(db: Database, household: number): Item[] {
  const rows = db
    .prepare(`SELECT ${ITEM_COLUMNS} FROM items WHERE household_id = ? AND removed_at IS NULL ORDER BY added_at, id`)
    .all(household) as unknown as ItemRow[];
  const onTrip = itemIdsOnOpenTrip(db, household);
  return rows.map((row) => toItem(db, row, onTrip));
}

/** A Listing the shopper may put on an Item: one its Store sells now (`isSoldNow`). */
function listingToChoose(db: Database, listingId: number): Listing {
  const listing = findListingById(db, listingId);
  if (!listing || !isStoreListing(listing)) throw new UnknownProductError(`No Product with listing id ${listingId}`);
  if (!isSoldNow(db, listing)) throw new UnknownProductError(`${listing.name} is no longer sold at ${listing.store.name}`);
  return listing;
}

/**
 * Puts a Product, or a Store brand item, on the List. If it is already on the List (the same
 * Listing, or for a Product any Store's Listing of the same Product), that Item gets one more
 * instead of appearing twice: its quantity goes up and it is Picked, unless it is on the open Trip
 * (then the Trip takes the new quantity, see the route). The owner's rule A for milestone 2 (#50).
 *
 * The kind follows from the Listing: a recognised own label (`isStoreBrand`) becomes a Store
 * brand item. `kind: 'store_brand'` marks an own label the name doesn't give away (a `Verse
 * halfvolle melk`); a recognised own label can't be added as a compared Product.
 */
export function addItem(
  db: Database,
  household: number,
  clock: Clock,
  listingId: number,
  quantity: number,
  requestedKind?: ItemKind,
): Item {
  const listing = listingToChoose(db, listingId);
  const storeBrand = isStoreBrand(listing.store.code, listing.name);
  if (storeBrand && requestedKind === 'product') {
    throw new InvalidItemError(`${listing.name} is a Store brand item of ${listing.store.name}; it is never compared`);
  }
  const kind: ItemKind = storeBrand ? 'store_brand' : (requestedKind ?? 'product');

  const existing = itemOnListFor(db, household, listing.id, kind === 'product' && listing.productId !== null);
  if (existing) {
    setQuantity(db, existing.id, Math.min(existing.quantity + quantity, MAX_QUANTITY));
    return existing.onTrip ? getItem(db, existing.id) : setPicked(db, existing.id, true);
  }

  const { lastInsertRowid } = db
    .prepare('INSERT INTO items (household_id, kind, listing_id, quantity, added_at) VALUES (?, ?, ?, ?, ?)')
    .run(household, kind, listingId, quantity, clock.now().toISOString());
  return getItem(db, Number(lastInsertRowid));
}

/**
 * The Item on the List for this Listing: the one holding the Listing itself, else a Product Item
 * whose chosen Product is `productId` (another Store's Listing of it).
 */
function itemOnListFor(db: Database, household: number, listingId: number, hasProduct: boolean): Item | undefined {
  const otherListingIds = hasProduct ? effectiveListingIds(db, household, listingId).filter((id) => id !== listingId) : [];
  const id = firstItemWithListing(db, household, [listingId]) ?? firstItemWithListing(db, household, otherListingIds, 'product');
  return id === undefined ? undefined : getItem(db, id);
}

/** The oldest Item on the List holding one of these Listings (of this kind, if given). */
function firstItemWithListing(db: Database, household: number, listingIds: readonly number[], kind?: ItemKind): number | undefined {
  if (listingIds.length === 0) return undefined;
  const row = db
    .prepare(
      `SELECT id FROM items WHERE household_id = ? AND removed_at IS NULL AND listing_id IN (${placeholders(listingIds.length)})
       ${kind ? 'AND kind = ?' : ''} ORDER BY id LIMIT 1`,
    )
    
    .get(household, ...listingIds, ...(kind ? [kind] : [])) as { id: number } | undefined;
  return row?.id;
}

/** `?, ?, ?` for n values in an SQL list. */
function placeholders(n: number): string {
  return Array.from({ length: n }, () => '?').join(', ');
}

export function setQuantity(db: Database, itemId: number, quantity: number): Item {
  const { changes } = db
    .prepare('UPDATE items SET quantity = ? WHERE id = ? AND removed_at IS NULL')
    .run(quantity, itemId);
  if (changes === 0) throw new UnknownItemError(`No Item ${itemId} on the List`);
  return getItem(db, itemId);
}

/**
 * Sets the Item's fallback Product to the Listing `fallbackListingId`, or clears it with null.
 * Only a Product has a fallback; it must be another Product, not a Store brand Listing.
 */
export function setFallback(db: Database, itemId: number, fallbackListingId: number | null): Item {
  const item = findItemOnList(db, itemId);
  if (fallbackListingId !== null) {
    if (item.kind !== 'product') throw new InvalidItemError('A Store brand item has no fallback Product');
    const fallback = listingToChoose(db, fallbackListingId);
    if (fallback.id === item.product.listingId) {
      throw new InvalidItemError('The fallback Product must differ from the chosen Product');
    }
    if (isStoreBrand(fallback.store.code, fallback.name)) {
      throw new InvalidItemError(`${fallback.name} is a Store brand item; a fallback must be a Product`);
    }
  }
  db.prepare('UPDATE items SET fallback_listing_id = ? WHERE id = ?').run(fallbackListingId, itemId);
  return getItem(db, itemId);
}

/** Throws unless the Item is this Household's (on its List or not): a Household cannot see or change another's Items. */
export function requireItemOf(db: Database, household: number, itemId: number): void {
  const row = db.prepare('SELECT household_id FROM items WHERE id = ?').get(itemId) as { household_id: number } | undefined;
  if (row?.household_id !== household) throw new UnknownItemError(`No Item ${itemId} on the List`);
}

/** The Item, if it is on the List. */
export function findItemOnList(db: Database, itemId: number): Item {
  const row = db
    .prepare(`SELECT ${ITEM_COLUMNS} FROM items WHERE id = ? AND removed_at IS NULL`)
    .get(itemId) as unknown as ItemRow | undefined;
  if (!row) throw new UnknownItemError(`No Item ${itemId} on the List`);
  return toItem(db, row);
}

/**
 * Swaps the Item's chosen Listing for another variant (brand, bio or not, Pack size), keeping
 * its quantity. If that variant is already on the List as another Item, the two are combined
 * into that Item, so a Listing never appears twice.
 *
 * The Item's kind follows the new Listing: a recognised Store brand Listing makes it a Store
 * brand item; a Store brand item stays one only when swapped within its own Store (an own label
 * the shopper marked by hand). A Store brand item has no fallback, and a fallback equal to the
 * new choice is dropped.
 */
export function swapProduct(db: Database, clock: Clock, itemId: number, listingId: number): Item {
  const listing = listingToChoose(db, listingId);

  return transaction(db, () => {
    const item = findItemOnList(db, itemId);
    const kind: ItemKind =
      isStoreBrand(listing.store.code, listing.name) ||
      (item.kind === 'store_brand' && item.store.code === listing.store.code)
        ? 'store_brand'
        : 'product';
    const fallbackListingId = item.kind === 'product' ? (item.fallback?.listingId ?? null) : null;

    const twin = db
      .prepare('SELECT id, quantity FROM items WHERE removed_at IS NULL AND listing_id = ? AND id != ? AND household_id = (SELECT household_id FROM items WHERE id = ?)')
      .get(listingId, itemId, itemId) as { id: number; quantity: number } | undefined;
    carryRejectedSuggestions(db, clock, itemId, twin?.id ?? itemId);
    if (twin) {
      removeItem(db, clock, itemId);
      return setQuantity(db, twin.id, Math.min(twin.quantity + item.quantity, MAX_QUANTITY));
    }

    const keepFallback = kind === 'product' && fallbackListingId !== listingId;
    db.prepare('UPDATE items SET listing_id = ?, kind = ?, fallback_listing_id = ? WHERE id = ?').run(
      listingId,
      kind,
      keepFallback ? fallbackListingId : null,
      itemId,
    );
    return getItem(db, itemId);
  });
}

/** Picks or unpicks one Item. */
export function setPicked(db: Database, itemId: number, picked: boolean): Item {
  if (picked && findItem(db, itemId)?.onTrip) throw new ItemOnTripError(`Item ${itemId} is on the Trip: it cannot be picked`);
  const { changes } = db
    .prepare('UPDATE items SET picked = ? WHERE id = ? AND removed_at IS NULL')
    .run(picked ? 1 : 0, itemId);
  if (changes === 0) throw new UnknownItemError(`No Item ${itemId} on the List`);
  return getItem(db, itemId);
}

/** Check all / none: picks or unpicks every Item on the List; Items on the open Trip are never picked. */
export function setAllPicked(db: Database, household: number, picked: boolean): void {
  const onTrip = picked ? [...itemIdsOnOpenTrip(db, household)] : [];
  db.prepare(
    `UPDATE items SET picked = ? WHERE household_id = ? AND removed_at IS NULL AND id NOT IN (${placeholders(onTrip.length)})`,
  ).run(
    picked ? 1 : 0,
    household,
    ...onTrip,
  );
}

/** Takes the Item off the List. */
export function removeItem(db: Database, clock: Clock, itemId: number): void {
  const { changes } = db
    .prepare('UPDATE items SET removed_at = ? WHERE id = ? AND removed_at IS NULL')
    .run(clock.now().toISOString(), itemId);
  if (changes === 0) throw new UnknownItemError(`No Item ${itemId} on the List`);
}

/**
 * Records that `quantity` of the Item was bought (a ticked Item of a closed Trip). The Item stays
 * on the List, unpicked, with its last quantity. If more was put on the List after it was ticked
 * (a quantity raised, or the Product added again), that extra is still to buy: it is left as the
 * Item's quantity and Picked, so the next Validation takes it. An Item no longer on the List is left as it is.
 */
export function markBought(db: Database, itemId: number, quantity: number): void {
  const row = db.prepare('SELECT quantity FROM items WHERE id = ? AND removed_at IS NULL').get(itemId) as
    | { quantity: number }
    | undefined;
  if (!row) return;
  const extra = row.quantity - quantity;
  if (extra > 0) setQuantity(db, itemId, extra);
  db.prepare('UPDATE items SET picked = ? WHERE id = ?').run(extra > 0 ? 1 : 0, itemId);
}

/** Picks the Item again, if it is still on the List: it was not bought, so it comes back on the next Trip. */
export function pickAgain(db: Database, itemId: number): void {
  db.prepare('UPDATE items SET picked = 1 WHERE id = ? AND removed_at IS NULL').run(itemId);
}

/** Unpicks the Item, if it is still on the List. */
export function unpick(db: Database, itemId: number): void {
  db.prepare('UPDATE items SET picked = 0 WHERE id = ? AND removed_at IS NULL').run(itemId);
}

function getItem(db: Database, itemId: number): Item {
  const row = db.prepare(`SELECT ${ITEM_COLUMNS} FROM items WHERE id = ?`).get(itemId) as unknown as ItemRow;
  return toItem(db, row);
}

/** The Item with this id, even if it has since left the List (a Trip keeps referring to it). */
export function findItem(db: Database, itemId: number): Item | undefined {
  const row = db.prepare(`SELECT ${ITEM_COLUMNS} FROM items WHERE id = ?`).get(itemId) as unknown as
    | ItemRow
    | undefined;
  return row && toItem(db, row);
}

function toItem(db: Database, row: ItemRow, onTripIds: ReadonlySet<number> = itemIdsOnOpenTrip(db, row.household_id)): Item {
  const listing = productRef(db, row.listing_id);
  const { id, quantity, added_at: addedAt } = row;
  const picked = row.picked === 1;
  const onTrip = onTripIds.has(id);
  const rejected = rejectedSuggestions(db, id).size;
  if (row.kind === 'store_brand') {
    return { id, kind: 'store_brand', store: listing.store, listing, quantity, picked, onTrip, addedAt, rejectedSuggestions: rejected };
  }
  const fallback = row.fallback_listing_id === null ? null : productRef(db, row.fallback_listing_id);
  return { id, kind: 'product', product: listing, fallback, quantity, picked, onTrip, addedAt, rejectedSuggestions: rejected };
}

function productRef(db: Database, listingId: number): ProductRef {
  const listing = findListingById(db, listingId);
  if (!listing) throw new Error(`An Item refers to missing Listing ${listingId}`);
  return {
    listingId: listing.id,
    name: listing.name,
    sizeText: listing.sizeText,
    packSize: listing.packSize,
    store: listing.store,
    priceCents: listing.priceCents,
    url: listing.url,
  };
}

/**
 * The Listings any Household has ever put on its List, as a chosen Product or a fallback,
 * including Items since removed or bought, in Listing id order. The daily Offer fetch asks the
 * Connectors about these.
 */
export function householdListingIds(db: Database, household: number): number[] {
  const rows = db
    .prepare(
      `SELECT listing_id AS id FROM items WHERE household_id = ?
       UNION SELECT fallback_listing_id FROM items WHERE household_id = ? AND fallback_listing_id IS NOT NULL
       ORDER BY id`,
    )
    .all(household, household) as unknown as Array<{ id: number }>;
  return rows.map((row) => row.id);
}

/** The id of every Listing that has ever been one of the Household's Items' Product, including removed and bought Items. */
export function everAddedListingIds(db: Database, household: number): Set<number> {
  const rows = db.prepare('SELECT DISTINCT listing_id FROM items WHERE household_id = ?').all(household) as unknown as Array<{ listing_id: number }>;
  return new Set(rows.map((r) => r.listing_id));
}
