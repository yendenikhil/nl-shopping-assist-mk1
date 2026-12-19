/** Persistence for Listings. Other features read Listings through this module, not raw SQL. */
import type { Database } from '../../db/database.ts';
import type { ListingRef, SourceListing } from '../../price-sources/price-source.ts';
import { byStoreOrder, STORE_CODES, type StoreCode, type StoreRef } from '../../stores.ts';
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
   * Catalogue's (#41), including once a refresh or an import overwrote an older live price.
   */
  liveAt: string | null;
  /** When this price was last seen (ISO 8601). */
  updatedAt: string;
  /** The Product this Listing is matched to; null for a Store brand item, which is never matched. */
  productId: number | null;
  /**
   * When `priceCents` was last known to be current (ISO 8601): when it was last seen, or earlier for
   * a catalogue price of a frozen Store (#48).
   */
  priceAt: string;
}

/**
 * The store listing id prefix of a retired Listing: one that carried a hand-entered price (#73) and
 * is kept only because an Item or a Trip refers to it. It has no price, and is never sold, matched or
 * searched.
 */
export const RETIRED_ID_PREFIX = 'retired:';

/** How long a price fetched live beats the Baseline catalogue's: an import within this keeps it (#41). */
export const LIVE_PRICE_KEPT_MS = 24 * 60 * 60 * 1000;

/**
 * Inserts the Listing, or updates the existing one for the same Store and store listing id.
 * `live`: the price was just fetched about this Listing, so its `live_at` is set. `refresh`: it
 * comes from a Catalogue refresh. Both are the Store's own price now, and win. A Baseline
 * catalogue price does not overwrite a price fetched live within LIVE_PRICE_KEPT_MS. An answer
 * without a size text says nothing about the size: the one the Listing has stays, and so does its
 * Pack size. Returns the price the Listing now has.
 */
export function upsertListing(
  db: Database,
  listing: SourceListing,
  seenAt: Date,
  { live = false, refresh = false } = {},
): number {
  const fromStore = live || refresh;
  const keepLiveSince = fromStore ? null : new Date(seenAt.getTime() - LIVE_PRICE_KEPT_MS).toISOString();
  db.prepare(
    `INSERT INTO listings (store, store_listing_id, name, price_cents, size_text, url, search_text, updated_at, ean, live_at, refreshed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (store, store_listing_id) DO UPDATE SET
       name = excluded.name,
       price_cents = CASE WHEN listings.live_at > ? THEN listings.price_cents ELSE excluded.price_cents END,
       size_text = CASE WHEN trim(excluded.size_text) = '' THEN listings.size_text ELSE excluded.size_text END,
       url = excluded.url,
       search_text = excluded.search_text,
       updated_at = excluded.updated_at,
       ean = coalesce(excluded.ean, listings.ean),
       live_at = coalesce(excluded.live_at, listings.live_at),
       refreshed_at = coalesce(excluded.refreshed_at, listings.refreshed_at)`,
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
    refresh ? seenAt.toISOString() : null,
    // A price from the Store always wins; the Baseline catalogue's only once the live one is a day old.
    keepLiveSince ?? '9999',
  );
  const row = db
    .prepare('SELECT price_cents FROM listings WHERE store = ? AND store_listing_id = ?')
    .get(listing.store, listing.storeListingId) as { price_cents: number };
  return row.price_cents;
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

/** Every Listing of the Store the catalogue has, sold or not; retired ones are left out. */
export function listingRefsOfStore(db: Database, store: StoreCode): ListingRef[] {
  const rows = db
    .prepare(
      `SELECT store_listing_id FROM listings WHERE store = ? AND store_listing_id NOT LIKE '${RETIRED_ID_PREFIX}%' ORDER BY id`,
    )
    .all(store) as Array<{ store_listing_id: string }>;
  return rows.map((row) => ({ store, storeListingId: row.store_listing_id }));
}

export function countListings(db: Database): number {
  return Number(db.prepare('SELECT COUNT(*) AS n FROM listings').get()?.n);
}

/**
 * Keeps a query to the Listings of today's Stores. A Lidl Listing a Trip or an Item still refers to
 * stays in the table: it is read by id only.
 */
const AT_A_STORE = `l.store IN (${STORE_CODES.map((code) => `'${code}'`).join(', ')})`;

const LISTING_COLUMNS = `l.id, l.store, s.name AS store_name, l.store_listing_id, l.name, l.price_cents,
  l.size_text, l.url, l.search_text, l.updated_at, l.product_id, l.live_at, l.refreshed_at,
  s.catalogue_unchanged_since AS store_unchanged_since`;

/** Listings whose search text contains every one of the given fragments. */
export function findListingsContainingAll(db: Database, fragments: readonly string[]): ListingRow[] {
  const where = fragments.map(() => "l.search_text LIKE ? ESCAPE '\\'").join(' AND ') || '1 = 1';
  return db
    .prepare(
      `SELECT ${LISTING_COLUMNS} FROM listings l JOIN stores s ON s.code = l.store
       WHERE ${where} AND ${AT_A_STORE} AND l.store_listing_id NOT LIKE '${RETIRED_ID_PREFIX}%'`,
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
  /** Since when the Store's part of the Baseline catalogue has stayed the same (catalogue-freshness.ts). */
  store_unchanged_since: string | null;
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
    priceAt: priceDate(row),
  };
}

/**
 * When the Listing's price was last known to be current: when it was fetched live, or for a
 * catalogue price, when the Store's part of the catalogue last changed if that is earlier than the
 * import that last saw it (a frozen Store, #48). `updated_at` stays the import's time: it says the
 * Listing was in that import.
 */
function priceDate(row: ListingRow): string {
  if (isLivePrice(row)) return row.updated_at;
  const since = row.store_unchanged_since;
  return since && since < row.updated_at ? since : row.updated_at;
}

/**
 * A Catalogue refresh replaces a live price fetched before it. An import keeps one for
 * LIVE_PRICE_KEPT_MS, so a later `updated_at` means it took the Baseline catalogue's.
 */
function isLivePrice(row: ListingRow): row is ListingRow & { live_at: string } {
  if (row.live_at === null || (row.refreshed_at !== null && row.refreshed_at >= row.live_at)) return false;
  return Date.parse(row.updated_at) - Date.parse(row.live_at) < LIVE_PRICE_KEPT_MS;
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
