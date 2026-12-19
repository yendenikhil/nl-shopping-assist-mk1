/**
 * The Catalogue refresh (GLOSSARY): one Store's whole range, from the Store's own Connector, into
 * the Catalogue. All or nothing: nothing is written until the whole answer is in, then everything
 * is written in one transaction.
 */
import { type Database, transaction } from '../../db/database.ts';
import type { AppDeps } from '../../deps.ts';
import { type SourceListing, StoreBlockedError, StoreNetworkError } from '../../price-sources/price-source.ts';
import type { StoreCode } from '../../stores.ts';
import { markConnectorBroken, markConnectorWorking } from '../connector-status/connector-status.ts';
import { matchUnmatchedListings } from '../matching/products.ts';
import { attachFolderOffers } from '../offers/offer-folder.ts';
import { forgetStoreFingerprint } from './catalogue-freshness.ts';
import { countListings, listingRefsOfStore, upsertListing } from './listings.ts';
import { forgetCataloguePriceHistory, recordPricePoint } from './price-history.ts';
import { lastSuccessfulRefresh, type RefreshErrorKind, recordRefreshFailure, recordRefreshSuccess } from './refresh-log.ts';

/** An answer with fewer than this share of the last successful refresh's Listings is refused. */
const MIN_SHARE_OF_LAST = 0.8;

/**
 * The Stores whose Baseline catalogue prices stood still for months. Kept, those would make real
 * prices look On Offer, so their first refresh drops that Price history. Jumbo's prices did change.
 */
const FROZEN_PRICE_STORES: readonly StoreCode[] = ['ah', 'dirk', 'vomar'];

export interface RefreshedCatalogue {
  store: StoreCode;
  /** Listings in the Store's answer: what it sells now. */
  listings: number;
  created: number;
  updated: number;
}

/** A refresh that changed nothing: the Store failed, or its answer was refused. */
export class CatalogueRefreshError extends Error {
  readonly kind: RefreshErrorKind;

  constructor(message: string, kind: RefreshErrorKind) {
    super(message);
    this.kind = kind;
  }
}

/** The app cannot refresh this Store: it has no Connector that gives a whole range. */
export class NotRefreshableError extends Error {}

export async function refreshCatalogue(
  { db, clock, priceSources }: Pick<AppDeps, 'db' | 'clock' | 'priceSources'>,
  store: string,
): Promise<RefreshedCatalogue> {
  const connector = priceSources.connectors.find((c) => c.store === store);
  if (!connector?.fetchRange) throw new NotRefreshableError(`No Catalogue refresh for "${store}"`);

  try {
    const answer = oncePerListing(await connector.fetchRange(listingRefsOfStore(db, connector.store)));
    refuseShortAnswer(db, connector.store, answer.length);
    const refreshed = write(db, connector.store, answer, clock.now());
    markConnectorWorking(db, connector.store);
    return refreshed;
  } catch (error) {
    const { message } = error as Error;
    const kind = errorKind(error);
    recordRefreshFailure(db, connector.store, clock.now(), kind, message);
    markConnectorBroken(db, connector.store, message, clock.now());
    throw new CatalogueRefreshError(message, kind);
  }
}

function oncePerListing(listings: readonly SourceListing[]): SourceListing[] {
  return [...new Map(listings.map((listing) => [listing.storeListingId, listing])).values()];
}

/** A Store that answers with far less than last time has more likely changed than stopped selling it all. */
function refuseShortAnswer(db: Database, store: StoreCode, count: number): void {
  if (count === 0) throw new Error('The Store answered with no Listings');
  const last = lastSuccessfulRefresh(db, store);
  if (last && count < last.listings * MIN_SHARE_OF_LAST) {
    throw new Error(`Only ${count} Listings, under ${MIN_SHARE_OF_LAST * 100}% of the ${last.listings} of the last refresh`);
  }
}

function errorKind(error: unknown): RefreshErrorKind {
  if (error instanceof StoreBlockedError) return 'blocked';
  return error instanceof StoreNetworkError ? 'network' : 'other';
}

/** The whole answer in one transaction. */
function write(db: Database, store: StoreCode, listings: readonly SourceListing[], seenAt: Date): RefreshedCatalogue {
  return transaction(db, () => {
    const first = lastSuccessfulRefresh(db, store) === undefined;
    if (first && FROZEN_PRICE_STORES.includes(store)) forgetCataloguePriceHistory(db, store);
    const before = countListings(db);
    for (const listing of listings) {
      upsertListing(db, listing, seenAt, { refresh: true });
      recordPricePoint(db, listing, seenAt);
    }
    const created = countListings(db) - before;
    matchUnmatchedListings(db, seenAt);
    attachFolderOffers(db);
    forgetStoreFingerprint(db, store);
    recordRefreshSuccess(db, store, seenAt, listings.length);
    return { store, listings: listings.length, created, updated: listings.length - created };
  });
}
