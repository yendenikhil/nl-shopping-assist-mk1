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
import { countListings, listingRefsOfStore, upsertListing } from './listings.ts';
import { forgetCataloguePriceHistory, recordPricePoint } from './price-history.ts';
import {
  lastSuccessfulRefresh,
  type RefreshErrorKind,
  recordRefreshFailure,
  recordRefreshSuccess,
  refreshStatuses,
  type StoreRefreshStatus,
} from './refresh-log.ts';

/** An answer with fewer than this share of the last successful refresh's Listings is refused. */
const MIN_SHARE_OF_LAST = 0.8;

/**
 * The Stores whose prices stood still for months in Checkjebon's dataset, where the Catalogue came
 * from before (ADR-0007). Kept, those would make real prices look On Offer, so their first refresh
 * drops that Price history. Jumbo's prices did change.
 */
const FROZEN_PRICE_STORES: readonly StoreCode[] = ['ah', 'dirk', 'vomar'];

/**
 * The Stores whose range may not be crawled: their refresh only re-prices the Listings the
 * Catalogue has, so there is nothing to refresh until it has some.
 */
const KNOWN_LISTINGS_ONLY: readonly StoreCode[] = ['jumbo'];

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

/** The app cannot refresh this Store: no Connector gives its range, or there is nothing to re-price. */
export class NotRefreshableError extends Error {}

const nothingToRefresh = (store: StoreCode, known: number): boolean => KNOWN_LISTINGS_ONLY.includes(store) && known === 0;

export async function refreshCatalogue(
  { db, clock, priceSources }: Pick<AppDeps, 'db' | 'clock' | 'priceSources'>,
  store: string,
): Promise<RefreshedCatalogue> {
  const connector = priceSources.connectors.find((c) => c.store === store);
  if (!connector?.fetchRange) throw new NotRefreshableError(`No Catalogue refresh for "${store}"`);
  const known = listingRefsOfStore(db, connector.store);
  if (nothingToRefresh(connector.store, known.length)) {
    throw new NotRefreshableError(`No Listings of "${store}" to re-price yet`);
  }

  try {
    const answer = oncePerListing(await connector.fetchRange(known));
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

/** How one Store's part in a refresh of every Store went. */
export type StoreRefreshResult =
  | RefreshedCatalogue
  | { store: StoreCode; error: string; kind: RefreshErrorKind }
  | { store: StoreCode; skipped: string };

/** Refreshes every Store that can be, one after another; one that fails does not stop the rest. */
export async function refreshAllCatalogues(
  deps: Pick<AppDeps, 'db' | 'clock' | 'priceSources'>,
): Promise<StoreRefreshResult[]> {
  const results: StoreRefreshResult[] = [];
  for (const { store, fetchRange } of deps.priceSources.connectors) {
    if (!fetchRange) continue;
    try {
      results.push(await refreshCatalogue(deps, store));
    } catch (error) {
      if (error instanceof NotRefreshableError) results.push({ store, skipped: error.message });
      else if (error instanceof CatalogueRefreshError) results.push({ store, error: error.message, kind: error.kind });
      else throw error;
    }
  }
  return results;
}

/** The Stores that can be refreshed now, in the Connectors' order, with what the schedule asks of each. */
export function refreshableStores({ db, priceSources }: Pick<AppDeps, 'db' | 'priceSources'>): Array<{
  store: StoreCode;
  empty: boolean;
  lastAttempt: StoreRefreshStatus['lastAttempt'];
}> {
  const statuses = refreshStatuses(db);
  return priceSources.connectors.flatMap(({ store, fetchRange }) => {
    const known = listingRefsOfStore(db, store).length;
    if (!fetchRange || nothingToRefresh(store, known)) return [];
    const lastAttempt = statuses.find((status) => status.store === store)?.lastAttempt ?? null;
    return [{ store, empty: known === 0, lastAttempt }];
  });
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
      upsertListing(db, listing, seenAt);
      recordPricePoint(db, listing, seenAt);
    }
    const created = countListings(db) - before;
    matchUnmatchedListings(db, seenAt);
    // Offer folders (#58): an Offer stored for a product the catalogue lacked attaches to its new Listing.
    attachFolderOffers(db);
    recordRefreshSuccess(db, store, seenAt, listings.length);
    return { store, listings: listings.length, created, updated: listings.length - created };
  });
}
