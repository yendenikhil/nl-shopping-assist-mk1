/**
 * The household's single running List (GLOSSARY: List, Item). No accounts (ADR-0003), so
 * there is exactly one List. Removed Items are kept (removed_at) but are no longer on the List.
 */
import type { Clock } from '../../clock.ts';
import type { Database } from '../../db/database.ts';
import { findListingById, type Listing } from '../catalogue/listings.ts';
import { isStoreBrand } from '../catalogue/store-brand.ts';

/**
 * A Product as an Item refers to it. Until Matching introduces Products, the Listing the
 * shopper picked stands in for its Product, so `listingId` identifies it.
 */
export interface ProductRef {
  listingId: number;
  name: string;
  sizeText: string;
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
  /** When the Item was put on the List (ISO 8601). */
  addedAt: string;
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
  /** When the Item was put on the List (ISO 8601). */
  addedAt: string;
}

/** Discriminated on `kind`. */
export type Item = ProductItem | StoreBrandItem;
export type ItemKind = Item['kind'];

export const MAX_QUANTITY = 99;

export class UnknownProductError extends Error {}
/** The request contradicts what the Item or Listing is (e.g. a Store brand Listing as a Product). */
export class InvalidItemError extends Error {}
export class UnknownItemError extends Error {}

interface ItemRow {
  id: number;
  kind: ItemKind;
  listing_id: number;
  fallback_listing_id: number | null;
  quantity: number;
  added_at: string;
}

const ITEM_COLUMNS = 'id, kind, listing_id, fallback_listing_id, quantity, added_at';

/** The Items on the List, oldest first. */
export function listItems(db: Database): Item[] {
  const rows = db
    .prepare(`SELECT ${ITEM_COLUMNS} FROM items WHERE removed_at IS NULL ORDER BY added_at, id`)
    .all() as unknown as ItemRow[];
  return rows.map((row) => toItem(db, row));
}

/**
 * Puts a Product, or a Store brand item, on the List. If that Listing is already on the List,
 * its quantity goes up instead of it appearing twice.
 *
 * The kind follows from the Listing: a recognised own label (`isStoreBrand`) becomes a Store
 * brand item. `kind: 'store_brand'` marks an own label the name doesn't give away (Lidl's
 * `Verse halfvolle melk`); a recognised own label can't be added as a compared Product.
 */
export function addItem(
  db: Database,
  clock: Clock,
  listingId: number,
  quantity: number,
  requestedKind?: ItemKind,
): Item {
  const listing = findListingById(db, listingId);
  if (!listing) throw new UnknownProductError(`No Product with listing id ${listingId}`);
  const storeBrand = isStoreBrand(listing.store.code, listing.name);
  if (storeBrand && requestedKind === 'product') {
    throw new InvalidItemError(`${listing.name} is a Store brand item of ${listing.store.name}; it is never compared`);
  }
  const kind: ItemKind = storeBrand ? 'store_brand' : (requestedKind ?? 'product');

  const existing = db
    .prepare('SELECT id, quantity FROM items WHERE removed_at IS NULL AND listing_id = ?')
    .get(listingId) as { id: number; quantity: number } | undefined;
  if (existing) return setQuantity(db, existing.id, Math.min(existing.quantity + quantity, MAX_QUANTITY));

  const { lastInsertRowid } = db
    .prepare('INSERT INTO items (kind, listing_id, quantity, added_at) VALUES (?, ?, ?, ?)')
    .run(kind, listingId, quantity, clock.now().toISOString());
  return getItem(db, Number(lastInsertRowid));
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
    const fallback = findListingById(db, fallbackListingId);
    if (!fallback) throw new UnknownProductError(`No Product with listing id ${fallbackListingId}`);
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

/** The Item, if it is on the List. */
export function findItemOnList(db: Database, itemId: number): Item {
  const row = db
    .prepare(`SELECT ${ITEM_COLUMNS} FROM items WHERE id = ? AND removed_at IS NULL`)
    .get(itemId) as unknown as ItemRow | undefined;
  if (!row) throw new UnknownItemError(`No Item ${itemId} on the List`);
  return toItem(db, row);
}

/** Takes the Item off the List. */
export function removeItem(db: Database, clock: Clock, itemId: number): void {
  const { changes } = db
    .prepare('UPDATE items SET removed_at = ? WHERE id = ? AND removed_at IS NULL')
    .run(clock.now().toISOString(), itemId);
  if (changes === 0) throw new UnknownItemError(`No Item ${itemId} on the List`);
}

function getItem(db: Database, itemId: number): Item {
  const row = db.prepare(`SELECT ${ITEM_COLUMNS} FROM items WHERE id = ?`).get(itemId) as unknown as ItemRow;
  return toItem(db, row);
}

function toItem(db: Database, row: ItemRow): Item {
  const listing = productRef(db, row.listing_id);
  const common = { id: row.id, quantity: row.quantity, addedAt: row.added_at };
  if (row.kind === 'store_brand') return { ...common, kind: 'store_brand', store: listing.store, listing };
  const fallback = row.fallback_listing_id === null ? null : productRef(db, row.fallback_listing_id);
  return { ...common, kind: 'product', product: listing, fallback };
}

function productRef(db: Database, listingId: number): ProductRef {
  const listing = findListingById(db, listingId);
  if (!listing) throw new Error(`An Item refers to missing Listing ${listingId}`);
  return {
    listingId: listing.id,
    name: listing.name,
    sizeText: listing.sizeText,
    store: listing.store,
    priceCents: listing.priceCents,
    url: listing.url,
  };
}
