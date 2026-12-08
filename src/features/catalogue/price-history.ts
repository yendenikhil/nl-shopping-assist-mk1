/** Price history: the recorded series of a Listing's prices, one point per day. */
import type { Database } from '../../db/database.ts';
import type { SourceListing } from '../../price-sources/price-source.ts';

export interface PriceHistoryPoint {
  /** Calendar day in Europe/Amsterdam, YYYY-MM-DD. */
  date: string;
  priceCents: number;
}

const HOUSEHOLD_TIME_ZONE = 'Europe/Amsterdam';
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: HOUSEHOLD_TIME_ZONE });

/** The household's calendar day (YYYY-MM-DD) at the given moment. */
export function householdDay(at: Date): string {
  return dayFormat.format(at);
}

/**
 * Records the Listing's price for the day of `seenAt`. A second recording on the same day
 * replaces that day's point (latest price wins), so there is never more than one per day.
 */
export function recordPricePoint(db: Database, listing: SourceListing, seenAt: Date): void {
  db.prepare(
    `INSERT INTO price_history (listing_id, price_date, price_cents, recorded_at)
     SELECT id, ?, ?, ? FROM listings WHERE store = ? AND store_listing_id = ?
     ON CONFLICT (listing_id, price_date) DO UPDATE SET
       price_cents = excluded.price_cents,
       recorded_at = excluded.recorded_at`,
  ).run(householdDay(seenAt), listing.priceCents, seenAt.toISOString(), listing.store, listing.storeListingId);
}

/** The Listing's Price history, oldest first. */
export function priceHistoryOf(db: Database, listingId: number): PriceHistoryPoint[] {
  const rows = db
    .prepare('SELECT price_date, price_cents FROM price_history WHERE listing_id = ? ORDER BY price_date')
    .all(listingId) as unknown as { price_date: string; price_cents: number }[];
  return rows.map((r) => ({ date: r.price_date, priceCents: r.price_cents }));
}
