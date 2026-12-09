/**
 * Refreshing Listings from a Store's Connector: current prices and Offers for the given Listings,
 * written in one transaction. Every fetched price becomes the Listing's price and its Price
 * history point for the day; the refreshed Listings' Offers are replaced by the running ones.
 * Used by the daily Offer fetch; live refresh at Validation (#24) calls it with the List's refs.
 */
import { transaction } from '../../db/database.ts';
import type { AppDeps } from '../../deps.ts';
import type { Connector, ListingRef } from '../../price-sources/price-source.ts';
import { upsertListing } from '../catalogue/listings.ts';
import { recordPricePoint } from '../catalogue/price-history.ts';
import { replaceOffers } from './offers.ts';

export interface RefreshResult {
  listings: number;
  offers: number;
}

/** Throws when the Connector fails; nothing is written then. */
export async function refreshFromConnector(
  { db, clock }: Pick<AppDeps, 'db' | 'clock'>,
  connector: Connector,
  refs: readonly ListingRef[],
): Promise<RefreshResult> {
  const ours = refs.filter((ref) => ref.store === connector.store);
  if (ours.length === 0) return { listings: 0, offers: 0 };

  // Listings first: a Connector may answer fetchOffers from the same response (AH does).
  const listings = await connector.fetchListings(ours);
  const offers = await connector.fetchOffers(ours);

  const seenAt = clock.now();
  return transaction(db, () => {
    for (const listing of listings) {
      upsertListing(db, listing, seenAt);
      recordPricePoint(db, listing, seenAt);
    }
    return { listings: listings.length, offers: replaceOffers(db, ours, offers, seenAt) };
  });
}
