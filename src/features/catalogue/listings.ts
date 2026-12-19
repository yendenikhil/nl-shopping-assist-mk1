/** Persistence for Listings. Other features read Listings through this module, not raw SQL. */
import type { Database } from '../../db/database.ts';
import type { SourceListing } from '../../price-sources/price-source.ts';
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
   * When a Store's Connector fetched the current price live (ISO 8601); null when it is the Baseline
   * catalogue's (#41), including once an import overwrote an older live price.
   */
  liveAt: string | null;
  /** When this price was last seen (ISO 8601). */
  updatedAt: string;
  /** The Product this Listing is matched to; null for a Store brand item, which is never matched. */
  productId: number | null;
  /**
   * True when this Listing exists only to carry a hand-entered price (src/features/hand-entered-prices/):
   * the Store has no real Listing of the Product. Such a Listing is never refreshed, matched or searched.
   */
  handEntered: boolean;
  /**
   * The Listing's prices (#33): the one a price source reported and the one the shopper typed in, each
   * with its date. A Listing that only carries a hand-entered price has no `fetched`.
   */
  prices: { fetched: DatedPrice | null; handEntered: DatedPrice | null };
  /** Which of `prices` `priceCents` is. Comparison picks it (parallel-prices.ts); here it is the fetched price if any. */
  usedPrice: 'fetched' | 'hand_entered';
}

export interface DatedPrice {
  priceCents: number;
  /** ISO 8601. */
  at: string;
}

/**
 * A hand-entered price is stored against its Product at its Store, as a Listing row of its own: the
 * placeholder Listing. Its store listing id is this prefix plus the Product id, which no price
 * source uses; `price_cents` and `updated_at` are the price and when the shopper entered it. While
 * the Store has no real Listing of the Product the placeholder is the option; once it has one, the
 * real Listing shows both prices (`withHandPrices` in products.ts) and the placeholder stays as storage.
 */
export const HAND_ENTERED_ID_PREFIX = 'hand:';

/** How long a price fetched live beats the Baseline catalogue's: an import within this keeps it (#41). */
export const LIVE_PRICE_KEPT_MS = 24 * 60 * 60 * 1000;

/**
 * Inserts the Listing, or updates the existing one for the same Store and store listing id.
 * `live`: the price comes from a Store's Connector, so the Listing's `live_at` is set. A Baseline
 * catalogue price does not overwrite a price fetched live within LIVE_PRICE_KEPT_MS. Returns the
 * price the Listing now has.
 */
export function upsertListing(db: Database, listing: SourceListing, seenAt: Date, { live = false } = {}): number {
  const keepLiveSince = live ? null : new Date(seenAt.getTime() - LIVE_PRICE_KEPT_MS).toISOString();
  db.prepare(
    `INSERT INTO listings (store, store_listing_id, name, price_cents, size_text, url, search_text, updated_at, ean, live_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (store, store_listing_id) DO UPDATE SET
       name = excluded.name,
       price_cents = CASE WHEN listings.live_at > ? THEN listings.price_cents ELSE excluded.price_cents END,
       size_text = excluded.size_text,
       url = excluded.url,
       search_text = excluded.search_text,
       updated_at = excluded.updated_at,
       ean = coalesce(excluded.ean, listings.ean),
       live_at = coalesce(excluded.live_at, listings.live_at)`,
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
    // A live price always wins; the catalogue's only once the live one is a day old.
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

export function countListings(db: Database): number {
  return Number(db.prepare('SELECT COUNT(*) AS n FROM listings').get()?.n);
}

/**
 * Keeps a query to the Listings of today's Stores. A Lidl Listing a Trip or an Item still refers to
 * stays in the table: it is read by id only.
 */
const AT_A_STORE = `l.store IN (${STORE_CODES.map((code) => `'${code}'`).join(', ')})`;

const LISTING_COLUMNS = `l.id, l.store, s.name AS store_name, l.store_listing_id, l.name, l.price_cents,
  l.size_text, l.url, l.search_text, l.updated_at, l.product_id, l.live_at,
  s.catalogue_unchanged_since AS store_unchanged_since`;

/**
 * Listings whose search text contains every one of the given fragments. Hand-entered prices are
 * left out: search shows what the Stores sell, and the shopper picks Products from it.
 */
export function findListingsContainingAll(db: Database, fragments: readonly string[]): ListingRow[] {
  const where = fragments.map(() => "l.search_text LIKE ? ESCAPE '\\'").join(' AND ') || '1 = 1';
  return db
    .prepare(
      `SELECT ${LISTING_COLUMNS} FROM listings l JOIN stores s ON s.code = l.store
       WHERE ${where} AND ${AT_A_STORE} AND l.store_listing_id NOT LIKE '${HAND_ENTERED_ID_PREFIX}%'`,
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
  /** Since when the Store's part of the Baseline catalogue has stayed the same (catalogue-freshness.ts). */
  store_unchanged_since: string | null;
}

export function toListing(row: ListingRow): Listing {
  const packSize = listingPackSize(row.name, row.size_text);
  const handEntered = row.store_listing_id.startsWith(HAND_ENTERED_ID_PREFIX);
  const own = { priceCents: row.price_cents, at: priceDate(row) };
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
    handEntered,
    prices: handEntered ? { fetched: null, handEntered: own } : { fetched: own, handEntered: null },
    usedPrice: handEntered ? 'hand_entered' : 'fetched',
  };
}

/**
 * When the Listing's price was last known to be current: when it was fetched live, or for a
 * catalogue price, when the Store's part of the catalogue last changed if that is earlier than the
 * import that last saw it (a frozen Store, #48). `updated_at` stays the import's time: it says the
 * Listing was in that import.
 */
function priceDate(row: ListingRow): string {
  if (isLivePrice(row) || row.store_listing_id.startsWith(HAND_ENTERED_ID_PREFIX)) return row.updated_at;
  const since = row.store_unchanged_since;
  return since && since < row.updated_at ? since : row.updated_at;
}

/** An import keeps a live price for LIVE_PRICE_KEPT_MS, so a later `updated_at` means it took the catalogue's. */
function isLivePrice(row: ListingRow): row is ListingRow & { live_at: string } {
  return row.live_at !== null && Date.parse(row.updated_at) - Date.parse(row.live_at) < LIVE_PRICE_KEPT_MS;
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

/**
 * Every real Listing of these Products at today's Stores, cheapest first. The Listings that only carry a hand-entered
 * price are left out: a Product has at most one Listing per Store, and the real one counts.
 */
export function findListingsOfProducts(db: Database, productIds: readonly number[]): Listing[] {
  if (productIds.length === 0) return [];
  const rows = db
    .prepare(
      `SELECT ${LISTING_COLUMNS} FROM listings l JOIN stores s ON s.code = l.store
       WHERE l.product_id IN (${productIds.map(() => '?').join(', ')}) AND ${AT_A_STORE}
         AND l.store_listing_id NOT LIKE '${HAND_ENTERED_ID_PREFIX}%' ORDER BY l.price_cents, l.id`,
    )
    .all(...productIds) as unknown as ListingRow[];
  return rows.map(toListing);
}

/** The ids of every Listing of the Product, one kept from Lidl included: which Items are of this Product. */
export function listingIdsOfProduct(db: Database, productId: number): number[] {
  const rows = db.prepare('SELECT id FROM listings WHERE product_id = ?').all(productId) as Array<{ id: number }>;
  return rows.map((row) => row.id);
}

/**
 * Records a hand-entered price as its Product's Listing at `store`, replacing an earlier one for
 * the same Product and Store. The name and size are copied from a Listing of the Product, so its
 * Pack size and Unit price read the same. Returns the Listing's id.
 */
export function upsertHandEnteredListing(
  db: Database,
  entry: { store: StoreCode; productId: number; name: string; sizeText: string; priceCents: number },
  enteredAt: Date,
): { id: number; storeListingId: string } {
  const storeListingId = `${HAND_ENTERED_ID_PREFIX}${entry.productId}`;
  db.prepare(
    `INSERT INTO listings (store, store_listing_id, name, price_cents, size_text, url, search_text, updated_at, product_id)
     VALUES (?, ?, ?, ?, ?, '', ?, ?, ?)
     ON CONFLICT (store, store_listing_id) DO UPDATE SET
       name = excluded.name,
       price_cents = excluded.price_cents,
       size_text = excluded.size_text,
       search_text = excluded.search_text,
       updated_at = excluded.updated_at`,
  ).run(
    entry.store,
    storeListingId,
    entry.name,
    entry.priceCents,
    entry.sizeText,
    normaliseForSearch(entry.name),
    enteredAt.toISOString(),
    entry.productId,
  );
  const row = db
    .prepare('SELECT id FROM listings WHERE store = ? AND store_listing_id = ?')
    .get(entry.store, storeListingId) as { id: number };
  return { id: row.id, storeListingId };
}

/** The hand-entered prices of these Products, as Listings. */
export function findHandEnteredListingsOfProducts(db: Database, productIds: readonly number[]): Listing[] {
  if (productIds.length === 0) return [];
  const rows = db
    .prepare(
      `SELECT ${LISTING_COLUMNS} FROM listings l JOIN stores s ON s.code = l.store
       WHERE l.product_id IN (${productIds.map(() => '?').join(', ')})
         AND l.store_listing_id LIKE '${HAND_ENTERED_ID_PREFIX}%'`,
    )
    .all(...productIds) as unknown as ListingRow[];
  return rows.map(toListing);
}

/** Every hand-entered price, as Listings, by name. */
export function findHandEnteredListings(db: Database): Listing[] {
  const rows = db
    .prepare(
      `SELECT ${LISTING_COLUMNS} FROM listings l JOIN stores s ON s.code = l.store
       WHERE l.store_listing_id LIKE '${HAND_ENTERED_ID_PREFIX}%' ORDER BY l.name, l.id`,
    )
    .all() as unknown as ListingRow[];
  return rows.map(toListing);
}
