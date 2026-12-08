/**
 * The household's single running List (GLOSSARY: List, Item). No accounts (ADR-0003), so
 * there is exactly one List. Removed Items are kept (removed_at) but are no longer on the List.
 */
import type { Clock } from '../../clock.ts';
import { type Database, transaction } from '../../db/database.ts';
import { findListingById, type Listing } from '../catalogue/listings.ts';

/**
 * A Product as an Item refers to it. Until Matching introduces Products, the Listing the
 * shopper picked stands in for its Product, so `listingId` identifies it.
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

/**
 * An Item for a chosen Product. Items are discriminated on `kind` so a Store brand item
 * (`kind: 'store_brand'`) can join the union, and an optional fallback Product can be added
 * as a field, without reshaping this one (#13).
 */
export interface ProductItem {
  id: number;
  kind: 'product';
  product: ProductRef;
  quantity: number;
  /** When the Item was put on the List (ISO 8601). */
  addedAt: string;
}

export type Item = ProductItem;

export const MAX_QUANTITY = 99;

export class UnknownProductError extends Error {}
export class UnknownItemError extends Error {}

interface ItemRow {
  id: number;
  kind: 'product';
  listing_id: number;
  quantity: number;
  added_at: string;
}

const ITEM_COLUMNS = 'id, kind, listing_id, quantity, added_at';

/** The Items on the List, oldest first. */
export function listItems(db: Database): Item[] {
  const rows = db
    .prepare(`SELECT ${ITEM_COLUMNS} FROM items WHERE removed_at IS NULL ORDER BY added_at, id`)
    .all() as unknown as ItemRow[];
  return rows.map((row) => toItem(db, row));
}

/**
 * Puts a Product on the List. If it is already on the List, its quantity goes up instead of
 * the Product appearing twice.
 */
export function addItem(db: Database, clock: Clock, listingId: number, quantity: number): Item {
  if (!findListingById(db, listingId)) throw new UnknownProductError(`No Product with listing id ${listingId}`);

  const existing = db
    .prepare("SELECT id, quantity FROM items WHERE removed_at IS NULL AND kind = 'product' AND listing_id = ?")
    .get(listingId) as { id: number; quantity: number } | undefined;
  if (existing) return setQuantity(db, existing.id, Math.min(existing.quantity + quantity, MAX_QUANTITY));

  const { lastInsertRowid } = db
    .prepare("INSERT INTO items (kind, listing_id, quantity, added_at) VALUES ('product', ?, ?, ?)")
    .run(listingId, quantity, clock.now().toISOString());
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
 * Swaps the Item's Product for another variant (brand, bio or not, Pack size), keeping its
 * quantity. If that variant is already on the List as another Item, the two are combined into
 * that Item, so a Product never appears twice.
 */
export function swapProduct(db: Database, clock: Clock, itemId: number, listingId: number): Item {
  if (!findListingById(db, listingId)) throw new UnknownProductError(`No Product with listing id ${listingId}`);

  return transaction(db, () => {
    const item = db
      .prepare('SELECT id, kind, quantity FROM items WHERE id = ? AND removed_at IS NULL')
      .get(itemId) as { id: number; kind: ItemRow['kind']; quantity: number } | undefined;
    if (!item) throw new UnknownItemError(`No Item ${itemId} on the List`);

    const twin = db
      .prepare('SELECT id, quantity FROM items WHERE removed_at IS NULL AND kind = ? AND listing_id = ? AND id != ?')
      .get(item.kind, listingId, itemId) as { id: number; quantity: number } | undefined;
    if (twin) {
      removeItem(db, clock, itemId);
      return setQuantity(db, twin.id, Math.min(twin.quantity + item.quantity, MAX_QUANTITY));
    }

    db.prepare('UPDATE items SET listing_id = ? WHERE id = ?').run(listingId, itemId);
    return getItem(db, itemId);
  });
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

/** The Item with this id, even if it has since left the List (a Trip keeps referring to it). */
export function findItem(db: Database, itemId: number): Item | undefined {
  const row = db.prepare(`SELECT ${ITEM_COLUMNS} FROM items WHERE id = ?`).get(itemId) as unknown as
    | ItemRow
    | undefined;
  return row && toItem(db, row);
}

function toItem(db: Database, row: ItemRow): Item {
  const listing = findListingById(db, row.listing_id);
  if (!listing) throw new Error(`Item ${row.id} refers to missing Listing ${row.listing_id}`);
  return {
    id: row.id,
    kind: row.kind,
    product: {
      listingId: listing.id,
      name: listing.name,
      sizeText: listing.sizeText,
      packSize: listing.packSize,
      store: listing.store,
      priceCents: listing.priceCents,
      url: listing.url,
    },
    quantity: row.quantity,
    addedAt: row.added_at,
  };
}
