/** Persistence for Listings. Other features read Listings through this module, not raw SQL. */
import type { Database } from '../../db/database.ts';
import type { SourceListing } from '../../price-sources/price-source.ts';
import type { StoreCode } from '../../stores.ts';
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
  /** When this price was last seen (ISO 8601). */
  updatedAt: string;
}

/** Inserts the Listing, or updates the existing one for the same Store and store listing id. */
export function upsertListing(db: Database, listing: SourceListing, seenAt: Date): void {
  db.prepare(
    `INSERT INTO listings (store, store_listing_id, name, price_cents, size_text, url, search_text, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (store, store_listing_id) DO UPDATE SET
       name = excluded.name,
       price_cents = excluded.price_cents,
       size_text = excluded.size_text,
       url = excluded.url,
       search_text = excluded.search_text,
       updated_at = excluded.updated_at`,
  ).run(
    listing.store,
    listing.storeListingId,
    listing.name,
    listing.priceCents,
    listing.sizeText,
    listing.url,
    normaliseForSearch(listing.name),
    seenAt.toISOString(),
  );
}

export function countListings(db: Database): number {
  return Number(db.prepare('SELECT COUNT(*) AS n FROM listings').get()?.n);
}

const LISTING_COLUMNS = `l.id, l.store, s.name AS store_name, l.store_listing_id, l.name, l.price_cents,
  l.size_text, l.url, l.search_text, l.updated_at`;

/** Listings whose search text contains every one of the given fragments. */
export function findListingsContainingAll(db: Database, fragments: readonly string[]): ListingRow[] {
  const where = fragments.map(() => "l.search_text LIKE ? ESCAPE '\\'").join(' AND ') || '1 = 1';
  return db
    .prepare(`SELECT ${LISTING_COLUMNS} FROM listings l JOIN stores s ON s.code = l.store WHERE ${where}`)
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
    updatedAt: row.updated_at,
  };
}

function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** The Listing with this id, or undefined if there is none. */
export function findListingById(db: Database, id: number): Listing | undefined {
  const row = db
    .prepare(`SELECT ${LISTING_COLUMNS} FROM listings l JOIN stores s ON s.code = l.store WHERE l.id = ?`)
    .get(id) as unknown as ListingRow | undefined;
  return row && toListing(row);
}
