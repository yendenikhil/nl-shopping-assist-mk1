/** Persistence for Listings. Other features read Listings through this module, not raw SQL. */
import type { Database } from '../../db/database.ts';
import type { ListingRef, SourceListing } from '../../price-sources/price-source.ts';
import { byStoreOrder, isStoreCode, STORE_CODES, type StoreCode, type StoreRef } from '../../stores.ts';
import { listingPackSize, type PackSize, type UnitPrice, unitPrice } from './pack-size.ts';
import { normaliseForSearch } from './search-text.ts';

export interface Listing {
  id: number;
  store: { code: StoreCode; name: string };
  storeListingId: string;
  name: string;
  priceCents: number;
  sizeText: string;
  /** Parsed Pack size; null when the size can't be read reliably. */
  packSize: PackSize | null;
  /** Price per kg, per L or per piece; null when the Listing is not comparable. */
  unitPrice: UnitPrice | null;
  /** False when the Pack size is unknown, so the Listing must not be compared on Unit price. */
  comparable: boolean;
  url: string;
  /**
   * When a Store's Connector fetched the current price live (ISO 8601); null when it is the
   * Catalogue's (#41), including once a Catalogue refresh overwrote an older live price.
   */
  liveAt: string | null;
  /** When the Store last gave this price (ISO 8601). */
  updatedAt: string;
  /** The Product this Listing is matched to; null for a Store brand item, which is never matched. */
  productId: number | null;
}

/**
 * The store listing id prefix of a retired Listing: one that carried a hand-entered price (#73) and
 * is kept only because an Item or a Trip refers to it. It has no price, and is never sold, matched or
 * searched.
 */
export const RETIRED_ID_PREFIX = 'retired:';

/**
 * Whether the Listing is one of a Store's products at all. A retired one, and one kept from Lidl,
 * which left the app, is only there for the Item or Trip that refers to it, and is never sold.
 */
export function isStoreListing(listing: Pick<Listing, 'store' | 'storeListingId'>): boolean {
  return isStoreCode(listing.store.code) && !listing.storeListingId.startsWith(RETIRED_ID_PREFIX);
}

/**
 * Inserts the Listing, or updates the existing one for the same Store and store listing id, with
 * the price the Store just gave. `live`: it was fetched about this very Listing, so its `live_at`
 * is set; otherwise it comes from a Catalogue refresh. An answer without a size text says nothing
 * about the size: the one the Listing has stays, and so does its Pack size. A price fetched live
 * after `seenAt` is newer (a refresh is dated by when it began): then the Listing is left as it is.
 */
export function upsertListing(db: Database, listing: SourceListing, seenAt: Date, { live = false } = {}): void {
  db.prepare(
    `INSERT INTO listings (store, store_listing_id, name, price_cents, size_text, url, search_text, updated_at, ean, live_at, refreshed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (store, store_listing_id) DO UPDATE SET
       name = excluded.name,
       price_cents = excluded.price_cents,
       size_text = CASE WHEN trim(excluded.size_text) = '' THEN listings.size_text ELSE excluded.size_text END,
       url = excluded.url,
       search_text = excluded.search_text,
       updated_at = excluded.updated_at,
       ean = coalesce(excluded.ean, listings.ean),
       dropped_by_import = 0,
       live_at = coalesce(excluded.live_at, listings.live_at),
       refreshed_at = coalesce(excluded.refreshed_at, listings.refreshed_at)
     WHERE coalesce(listings.live_at, '') <= excluded.updated_at`,
  ).run(
    listing.store,
    listing.storeListingId,
    listing.name,
    listing.priceCents,
    listing.sizeText,
    listing.url,
    normaliseForSearch(listing.name),
    seenAt.toISOString(),
    listing.ean ?? null,
    live ? seenAt.toISOString() : null,
    live ? null : seenAt.toISOString(),
  );
}

/** Puts the Listing on a Product (Matching, #14: a Listing belongs to exactly one Product). */
export function setListingProduct(db: Database, listingId: number, productId: number): void {
  db.prepare('UPDATE listings SET product_id = ? WHERE id = ?').run(productId, listingId);
}

/** The id of the Listing a Store knows by this id, or undefined when the catalogue lacks it. */
export function findListingIdByStoreId(db: Database, store: StoreCode, storeListingId: string): number | undefined {
  const row = db.prepare('SELECT id FROM listings WHERE store = ? AND store_listing_id = ?').get(store, storeListingId) as
    | { id: number }
    | undefined;
  return row?.id;
}

/**
 * The Catalogue refresh found the Store still selling the Listing, but with no price. Its price and
 * the date of that price stay as they are.
 */
export function markSoldWithoutPrice(db: Database, ref: ListingRef, seenAt: Date): void {
  db.prepare('UPDATE listings SET unpriced_at = ?, dropped_by_import = 0 WHERE store = ? AND store_listing_id = ?').run(
    seenAt.toISOString(),
    ref.store,
    ref.storeListingId,
  );
}

/** Whether a refresh since `at` found the Store selling the Listing without a price. */
export function soldWithoutPriceSince(db: Database, listingId: number, at: string): boolean {
  return db.prepare('SELECT 1 FROM listings WHERE id = ? AND unpriced_at >= ?').get(listingId, at) !== undefined;
}

/**
 * Whether the last import of Checkjebon's dataset, before the app stopped using it, left the Listing
 * out and nothing has seen it since.
 */
export function wasDroppedByImport(db: Database, listingId: number): boolean {
  return db.prepare('SELECT 1 FROM listings WHERE id = ? AND dropped_by_import = 1').get(listingId) !== undefined;
}

/** Every Listing of the Store the catalogue has, sold or not; retired ones are left out. */
export function listingRefsOfStore(db: Database, store: StoreCode): ListingRef[] {
  const rows = db
    .prepare(
      `SELECT store_listing_id FROM listings WHERE store = ? AND store_listing_id NOT LIKE '${RETIRED_ID_PREFIX}%' ORDER BY id`,
    )
    .all(store) as Array<{ store_listing_id: string }>;
  return rows.map((row) => ({ store, storeListingId: row.store_listing_id }));
}

/**
 * Keeps a query to the Listings of today's Stores. A Lidl Listing a Trip or an Item still refers to
 * stays in the table: it is read by id only.
 */
export const AT_A_STORE = `l.store IN (${STORE_CODES.map((code) => `'${code}'`).join(', ')})`;

/** The same for these Stores only: the ones a Household uses (ADR-0014). */
const atStores = (stores: readonly StoreCode[]) => `l.store IN (${stores.filter(isStoreCode).map((code) => `'${code}'`).join(', ')})`;

export const LISTING_COLUMNS = `l.id, l.store, s.name AS store_name, l.store_listing_id, l.name, l.price_cents,
  l.size_text, l.url, l.search_text, l.updated_at, l.product_id, l.live_at, l.refreshed_at`;

/** Listings whose search text contains every one of the given fragments. */
export function findListingsContainingAll(db: Database, fragments: readonly string[], stores: readonly StoreCode[] = STORE_CODES): ListingRow[] {
  const where = fragments.map(() => "l.search_text LIKE ? ESCAPE '\\'").join(' AND ') || '1 = 1';
  return db
    .prepare(
      `SELECT ${LISTING_COLUMNS} FROM listings l JOIN stores s ON s.code = l.store
       WHERE ${where} AND ${atStores(stores)} AND l.store_listing_id NOT LIKE '${RETIRED_ID_PREFIX}%'`,
    )
    .all(...fragments.map((f) => `%${escapeLike(f)}%`)) as unknown as ListingRow[];
}

export interface ListingRow {
  id: number;
  store: StoreCode;
  store_name: string;
  store_listing_id: string;
  name: string;
  price_cents: number;
  size_text: string;
  url: string;
  search_text: string;
  updated_at: string;
  product_id: number | null;
  live_at: string | null;
  refreshed_at: string | null;
}

export function toListing(row: ListingRow): Listing {
  const packSize = listingPackSize(row.name, row.size_text);
  return {
    id: row.id,
    store: { code: row.store, name: row.store_name },
    storeListingId: row.store_listing_id,
    name: row.name,
    priceCents: row.price_cents,
    sizeText: row.size_text,
    packSize,
    unitPrice: packSize ? unitPrice(row.price_cents, packSize) : null,
    comparable: packSize !== null,
    url: row.url,
    liveAt: isLivePrice(row) ? row.live_at : null,
    updatedAt: row.updated_at,
    productId: row.product_id,
  };
}

/** A Catalogue refresh replaces a live price fetched before it. */
function isLivePrice(row: ListingRow): row is ListingRow & { live_at: string } {
  return row.live_at !== null && (row.refreshed_at === null || row.refreshed_at < row.live_at);
}

function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Every Store's code and display name, in the order shown, including Lidl, which a past Trip can
 * name. The `stores` table belongs to this module.
 */
export function allStores(db: Database): StoreRef[] {
  const rows = db.prepare('SELECT code, name FROM stores').all() as Array<{ code: StoreCode; name: string }>;
  return rows.map((row) => ({ code: row.code, name: row.name })).sort(byStoreOrder);
}

/** The Listing with this id, or undefined if there is none. */
export function findListingById(db: Database, id: number): Listing | undefined {
  const row = db
    .prepare(`SELECT ${LISTING_COLUMNS} FROM listings l JOIN stores s ON s.code = l.store WHERE l.id = ?`)
    .get(id) as unknown as ListingRow | undefined;
  return row && toListing(row);
}

/** Every Listing of these Products at today's Stores, cheapest first; retired ones are left out. */
export function findListingsOfProducts(db: Database, productIds: readonly number[]): Listing[] {
  if (productIds.length === 0) return [];
  const rows = db
    .prepare(
      `SELECT ${LISTING_COLUMNS} FROM listings l JOIN stores s ON s.code = l.store
       WHERE l.product_id IN (${productIds.map(() => '?').join(', ')}) AND ${AT_A_STORE}
         AND l.store_listing_id NOT LIKE '${RETIRED_ID_PREFIX}%' ORDER BY l.price_cents, l.id`,
    )
    .all(...productIds) as unknown as ListingRow[];
  return rows.map(toListing);
}

/** The ids of every Listing of the Product, one kept from Lidl included: which Items are of this Product. */
export function listingIdsOfProduct(db: Database, productId: number): number[] {
  const rows = db.prepare('SELECT id FROM listings WHERE product_id = ?').all(productId) as Array<{ id: number }>;
  return rows.map((row) => row.id);
}
