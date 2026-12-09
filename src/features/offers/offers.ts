/**
 * Persistence for Offers (GLOSSARY: Offer). Other features read Offers through this module.
 * An Offer counts only on the days of its validity window, judged by the injected clock in the
 * household's time zone, so an expired Offer is ignored without having to be deleted.
 */
import type { Database } from '../../db/database.ts';
import type { ListingRef, LoyaltyCard, OfferMechanism, SourceOffer } from '../../price-sources/price-source.ts';
import { findListingById, findListingIdByStoreId } from '../catalogue/listings.ts';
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

/**
 * Every Offer running on the household's day of `now` (from the injected clock), by Listing id.
 * A folder Offer the Listing's own refresh also reports (same terms) counts once. A folder Offer
 * whose text is no mechanism (Jumbo's folder has no shelf price) is a "N% korting" or "N,NN
 * korting" applied to the Listing's current price, or, when it is neither, not an Offer on the
 * Listing (it stays in the folder for browsing).
 */
export function runningOffers(db: Database, now: Date): Offer[] {
  const today = householdDay(now);
  const rows = db
    .prepare(
      `SELECT listing_id, source, mechanism, description, valid_from, valid_until, loyalty_card
       FROM offers
       WHERE listing_id IS NOT NULL AND valid_from <= ? AND valid_until >= ?
       ORDER BY listing_id, id`,
    )
    .all(today, today) as unknown as OfferRow[];
  const offers = rows.flatMap((row) => {
    const mechanism =
      row.mechanism !== null ? (JSON.parse(row.mechanism) as OfferMechanism) : mechanismFromListingPrice(db, row.listing_id, row.description);
    if (!mechanism) return [];
    const offer: Offer = {
      listingId: row.listing_id,
      mechanism,
      description: row.description,
      validFrom: row.valid_from,
      validUntil: row.valid_until,
      loyaltyCard: row.loyalty_card,
    };
    return [{ offer, source: row.source }];
  });
  const sameTerms = (a: Offer, b: Offer) =>
    a.listingId === b.listingId &&
    a.validFrom === b.validFrom &&
    a.validUntil === b.validUntil &&
    JSON.stringify(a.mechanism) === JSON.stringify(b.mechanism);
  const ofListing = offers.filter((o) => o.source === 'listing').map((o) => o.offer);
  return offers.filter((o) => o.source === 'listing' || !ofListing.some((l) => sameTerms(l, o.offer))).map((o) => o.offer);
}

/** A folder text with no mechanism, read against the Listing's current price (see `mechanismFromText`). */
function mechanismFromListingPrice(db: Database, listingId: number, text: string): OfferMechanism | undefined {
  const listing = findListingById(db, listingId);
  return listing ? mechanismFromText(text, listing.priceCents) : undefined;
}

/** "25% korting" or "4,00 korting" on a Listing priced `priceCents`: one item then costs the reduced price. */
function mechanismFromText(text: string, priceCents: number): OfferMechanism | undefined {
  const percent = /^(\d+)\s*%\s*korting$/i.exec(text.trim());
  const amount = /^(?:€\s*)?(\d+)[,.](\d{2})\s*korting$/i.exec(text.trim());
  const reduced = percent
    ? Math.round((priceCents * (100 - Number(percent[1]))) / 100)
    : amount
      ? priceCents - (Number(amount[1]) * 100 + Number(amount[2]))
      : undefined;
  return reduced !== undefined && reduced > 0 && reduced < priceCents ? { kind: 'straight_price', priceCents: reduced } : undefined;
}

/** Where an `offers` row came from: a Listing's own refresh, or a Store's Offer folder. */
export type OfferSource = 'listing' | 'folder';

interface OfferRow {
  listing_id: number;
  source: OfferSource;
  mechanism: string | null;
  description: string;
  valid_from: string;
  valid_until: string;
  loyalty_card: LoyaltyCard | null;
}
