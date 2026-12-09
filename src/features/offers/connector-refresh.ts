/**
 * Refreshing Listings from a Store's Connector: current prices and Offers for the given Listings,
 * written in one transaction. Every fetched price becomes the Listing's price and its Price
 * history point for the day; the refreshed Listings' Offers are replaced by the running ones.
 * Used by the daily Offer fetch, and by live refresh at Validation with the List's refs. The
 * outcome sets or clears the Store's "Connector broken" status.
 */
import { transaction } from '../../db/database.ts';
import type { AppDeps } from '../../deps.ts';
import type { Connector, ListingRef } from '../../price-sources/price-source.ts';
import { upsertListing } from '../catalogue/listings.ts';
import { recordPricePoint } from '../catalogue/price-history.ts';
import { markConnectorBroken, markConnectorWorking } from '../connector-status/connector-status.ts';
import { attachFolderOffers } from './offer-folder.ts';
import { replaceOffers } from './offers.ts';

export interface RefreshResult {
  listings: number;
  offers: number;
}

/** Throws when the Connector fails; no prices or Offers are written then. */
export async function refreshFromConnector(
  { db, clock }: Pick<AppDeps, 'db' | 'clock'>,
  connector: Connector,
  refs: readonly ListingRef[],
  /** `timeoutMs`: how long the Connector gets to answer. Without it, only its requests time out. */
  { timeoutMs }: { timeoutMs?: number } = {},
): Promise<RefreshResult> {
  const ours = refs.filter((ref) => ref.store === connector.store);
  // Nothing to ask, so nothing learnt about the Connector either.
  if (ours.length === 0) return { listings: 0, offers: 0 };

  try {
    const fetched = async () => ({
      // Listings first: a Connector may answer fetchOffers from the same response (AH does).
      listings: await connector.fetchListings(ours),
      offers: await connector.fetchOffers(ours),
    });
    // A late answer is dropped: nothing is written once the Connector was given up on.
    const { listings, offers } = await (timeoutMs === undefined ? fetched() : within(timeoutMs, fetched()));

    const seenAt = clock.now();
    return transaction(db, () => {
      for (const listing of listings) {
        upsertListing(db, listing, seenAt, { live: true });
        recordPricePoint(db, listing, seenAt);
      }
      attachFolderOffers(db);
      markConnectorWorking(db, connector.store);
      return { listings: listings.length, offers: replaceOffers(db, ours, offers, seenAt) };
    });
  } catch (error) {
    markConnectorBroken(db, connector.store, (error as Error).message, clock.now());
    throw error;
  }
}

/** The promise's result, or an error when it takes longer than `ms`. */
async function within<T>(ms: number, promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`No answer within ${ms / 1000} s`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
