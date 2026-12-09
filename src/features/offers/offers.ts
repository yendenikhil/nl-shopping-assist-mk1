/**
 * Persistence for Offers (GLOSSARY: Offer). Other features read Offers through this module.
 * An Offer counts only on the days of its validity window, judged by the injected clock in the
 * household's time zone, so an expired Offer is ignored without having to be deleted.
 */
import type { Database } from '../../db/database.ts';
import type { ListingRef, LoyaltyCard, OfferMechanism, SourceOffer } from '../../price-sources/price-source.ts';
import { findListingIdByStoreId } from '../catalogue/listings.ts';
import { householdDay } from '../catalogue/price-history.ts';

/** An Offer on a Listing we know. */
export interface Offer {
  listingId: number;
  mechanism: OfferMechanism;
  description: string;
  validFrom: string;
  validUntil: string;
  loyaltyCard: LoyaltyCard | null;
}

/**
 * Replaces the Offers of the refreshed Listings with what the Connector returned now, so an Offer
 * the Store stopped running disappears. Offers on Listings we don't know are skipped.
 */
export function replaceOffers(
  db: Database,
  refreshed: readonly ListingRef[],
  offers: readonly SourceOffer[],
  fetchedAt: Date,
): number {
  // Folder Offers (offer-folder.ts) are the folder's, replaced only by the next folder fetch.
  const remove = db.prepare("DELETE FROM offers WHERE listing_id = ? AND source = 'listing'");
  const forget = (ref: ListingRef) => {
    const listingId = findListingIdByStoreId(db, ref.store, ref.storeListingId);
    if (listingId !== undefined) remove.run(listingId);
  };
  for (const ref of refreshed) forget(ref);
  for (const offer of offers) forget(offer.listing);

  const insert = db.prepare(
    `INSERT INTO offers (listing_id, mechanism, description, valid_from, valid_until, loyalty_card, fetched_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  let stored = 0;
  for (const offer of offers) {
    const listingId = findListingIdByStoreId(db, offer.listing.store, offer.listing.storeListingId);
    if (listingId === undefined) continue;
    insert.run(
      listingId,
      JSON.stringify(offer.mechanism),
      offer.description,
      offer.validFrom,
      offer.validUntil,
      offer.loyaltyCard,
      fetchedAt.toISOString(),
    );
    stored += 1;
  }
  return stored;
}

/** Every Offer running today, by Listing id (a Listing may have more than one). */
export function runningOffersByListing(db: Database, now: Date): Map<number, Offer[]> {
  const byListing = new Map<number, Offer[]>();
  for (const offer of runningOffers(db, now)) {
    byListing.set(offer.listingId, [...(byListing.get(offer.listingId) ?? []), offer]);
  }
  return byListing;
}

/** Every Offer running on the household's day of `now` (from the injected clock), by Listing id. */
export function runningOffers(db: Database, now: Date): Offer[] {
  const today = householdDay(now);
  const rows = db
    .prepare(
      // A folder Offer the Listing's own refresh also reports (same terms) counts once.
      `SELECT listing_id, mechanism, description, valid_from, valid_until, loyalty_card FROM offers o
       WHERE listing_id IS NOT NULL AND valid_from <= ? AND valid_until >= ?
         AND NOT (source = 'folder' AND EXISTS (
           SELECT 1 FROM offers x WHERE x.source = 'listing' AND x.listing_id = o.listing_id
             AND x.mechanism IS o.mechanism AND x.valid_from = o.valid_from AND x.valid_until = o.valid_until))
       ORDER BY listing_id, id`,
    )
    .all(today, today) as unknown as OfferRow[];
  return rows.map((row) => ({
    listingId: row.listing_id,
    mechanism: JSON.parse(row.mechanism) as OfferMechanism,
    description: row.description,
    validFrom: row.valid_from,
    validUntil: row.valid_until,
    loyaltyCard: row.loyalty_card,
  }));
}

interface OfferRow {
  listing_id: number;
  mechanism: string;
  description: string;
  valid_from: string;
  valid_until: string;
  loyalty_card: LoyaltyCard | null;
}
