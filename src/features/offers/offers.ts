/**
 * Persistence for Offers (GLOSSARY: Offer). Other features read Offers through this module.
 * An Offer counts only on the days of its validity window, judged by the injected clock in the
 * household's time zone, so an expired Offer is ignored without having to be deleted.
 */
import type { Clock } from '../../clock.ts';
import type { Database } from '../../db/database.ts';
import type { ListingRef, LoyaltyCard, OfferMechanism, SourceOffer } from '../../price-sources/price-source.ts';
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
  const remove = db.prepare(
    'DELETE FROM offers WHERE listing_id = (SELECT id FROM listings WHERE store = ? AND store_listing_id = ?)',
  );
  for (const ref of refreshed) remove.run(ref.store, ref.storeListingId);
  for (const offer of offers) remove.run(offer.listing.store, offer.listing.storeListingId);

  const insert = db.prepare(
    `INSERT INTO offers (listing_id, mechanism, description, valid_from, valid_until, loyalty_card, fetched_at)
     SELECT id, ?, ?, ?, ?, ?, ? FROM listings WHERE store = ? AND store_listing_id = ?`,
  );
  let stored = 0;
  for (const offer of offers) {
    const { changes } = insert.run(
      JSON.stringify(offer.mechanism),
      offer.description,
      offer.validFrom,
      offer.validUntil,
      offer.loyaltyCard,
      fetchedAt.toISOString(),
      offer.listing.store,
      offer.listing.storeListingId,
    );
    stored += Number(changes);
  }
  return stored;
}

/** Every Offer running today, by Listing id (a Listing may have more than one). */
export function runningOffersByListing(db: Database, clock: Clock): Map<number, Offer[]> {
  const byListing = new Map<number, Offer[]>();
  for (const offer of runningOffers(db, clock)) {
    byListing.set(offer.listingId, [...(byListing.get(offer.listingId) ?? []), offer]);
  }
  return byListing;
}

/** Every Offer running today, ordered by Listing id. */
export function runningOffers(db: Database, clock: Clock): Offer[] {
  const today = householdDay(clock.now());
  const rows = db
    .prepare(
      `SELECT listing_id, mechanism, description, valid_from, valid_until, loyalty_card FROM offers
       WHERE valid_from <= ? AND valid_until >= ? ORDER BY listing_id, id`,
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
