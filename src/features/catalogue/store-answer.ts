/**
 * Writing what a Store answered into the Catalogue, the same way for a Catalogue refresh, a
 * Connector refresh (Price check, daily Offer fetch) and the live Jumbo search.
 */
import type { Database } from '../../db/database.ts';
import type { SourceListing } from '../../price-sources/price-source.ts';
import { matchUnmatchedListings } from '../matching/products.ts';
import { attachFolderOffers } from '../offers/offer-folder.ts';
import { findListingIdByStoreId, upsertListing } from './listings.ts';
import { recordPricePoint } from './price-history.ts';

export interface StoreAnswerOptions {
  /** A Connector fetched these about the Listings themselves, not a Catalogue refresh (`upsertListing`). */
  live?: boolean;
  /** Matches also when no Listing is new. */
  rematch?: boolean;
}

/**
 * Each Listing with its Price history point for the day of `seenAt`; then, for the new ones,
 * Matching and the folder Offers that were waiting for them. Returns the Listings' ids, the new ones
 * apart. Call inside a transaction.
 */
export function keepStoreAnswer(
  db: Database,
  listings: readonly SourceListing[],
  seenAt: Date,
  { live = false, rematch = false }: StoreAnswerOptions = {},
): { created: number[]; updated: number[] } {
  const created: number[] = [];
  const updated: number[] = [];
  for (const listing of listings) {
    const known = findListingIdByStoreId(db, listing.store, listing.storeListingId);
    upsertListing(db, listing, seenAt, { live });
    recordPricePoint(db, listing, seenAt);
    if (known === undefined) created.push(findListingIdByStoreId(db, listing.store, listing.storeListingId)!);
    else updated.push(known);
  }
  // Matching reads the whole catalogue: only a new Listing needs it.
  if (rematch || created.length > 0) {
    matchUnmatchedListings(db, seenAt);
    attachFolderOffers(db);
  }
  return { created, updated };
}
