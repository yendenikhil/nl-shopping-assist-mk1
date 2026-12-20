/** Price history: the recorded series of a Listing's prices, one point per day. */
import type { Database } from '../../db/database.ts';
import type { SourceListing } from '../../price-sources/price-source.ts';
import type { StoreCode } from '../../stores.ts';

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
 * replaces that day's point (latest price wins), so there is never more than one per day. A price
 * seen before the one the point holds does not replace it.
 */
export function recordPricePoint(db: Database, listing: SourceListing, seenAt: Date): void {
  db.prepare(
    `INSERT INTO price_history (listing_id, price_date, price_cents, recorded_at)
     SELECT id, ?, ?, ? FROM listings WHERE store = ? AND store_listing_id = ?
     ON CONFLICT (listing_id, price_date) DO UPDATE SET
       price_cents = excluded.price_cents,
       recorded_at = excluded.recorded_at,
       frozen = 0
     WHERE excluded.recorded_at >= price_history.recorded_at`,
  ).run(householdDay(seenAt), listing.priceCents, seenAt.toISOString(), listing.store, listing.storeListingId);
}

/**
 * Deletes the Store's points marked as Checkjebon's frozen prices when the app stopped using that
 * dataset (migration remove-checkjebon): there are none left after its first Catalogue refresh.
 * Cannot be undone.
 */
export function forgetFrozenPriceHistory(db: Database, store: StoreCode): void {
  db.prepare('DELETE FROM price_history WHERE frozen = 1 AND listing_id IN (SELECT id FROM listings WHERE store = ?)').run(store);
}

/** The Listing's Price history, oldest first. */
export function priceHistoryOf(db: Database, listingId: number): PriceHistoryPoint[] {
  const rows = db
    .prepare('SELECT price_date, price_cents FROM price_history WHERE listing_id = ? ORDER BY price_date')
    .all(listingId) as unknown as { price_date: string; price_cents: number }[];
  return rows.map((r) => ({ date: r.price_date, priceCents: r.price_cents }));
}

/** How far back the Usual price looks: 8 weeks. */
export const USUAL_PRICE_DAYS = 56;

/**
 * The Listing's Usual price (GLOSSARY): the median of its Price history over the USUAL_PRICE_DAYS
 * before the day of `at` (of an even number of points the lower middle one, so it is always a
 * price that was really seen). Price history holds shelf prices, without Offers. The day of `at`
 * is left out: its price is the one being judged. Null without earlier points.
 */
export function usualPriceCents(db: Database, listingId: number, at: Date): number | null {
  const day = householdDay(at);
  const from = daysBefore(day, USUAL_PRICE_DAYS);
  const prices = priceHistoryOf(db, listingId)
    .filter((point) => point.date >= from && point.date < day)
    .map((point) => point.priceCents)
    .sort((a, b) => a - b);
  return prices[Math.floor((prices.length - 1) / 2)] ?? null;
}

/** The calendar day `days` before `day` (both YYYY-MM-DD). */
function daysBefore(day: string, days: number): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}
