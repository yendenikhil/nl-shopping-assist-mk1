/**
 * The Catalogue refresh (GLOSSARY): one Store's whole range, from the Store's own Connector, into
 * the Catalogue. All or nothing: nothing is written until the whole answer is in, then everything
 * is written in one transaction.
 */
import { type Database, transaction } from '../../db/database.ts';
import type { AppDeps } from '../../deps.ts';
import type { Connector, SourceListing } from '../../price-sources/price-source.ts';
import { failureKind } from '../../price-sources/store-answers.ts';
import { isStoreCode, type StoreCode } from '../../stores.ts';
import { markConnectorBroken, markConnectorWorking } from '../connector-status/connector-status.ts';
import { listingRefsOfStore, markSoldWithoutPrice } from './listings.ts';
import { forgetFrozenPriceHistory } from './price-history.ts';
import { lockStoreRefresh } from './refresh-lock.ts';
import {
  attemptMark,
  catchUpSince,
  firstAttemptAt,
  lastSuccessfulRefresh,
  latestAttemptSince,
  type RefreshErrorKind,
  recordRefreshFailure,
  recordRefreshSuccess,
  refreshStatuses,
  type StoreRefreshStatus,
  succeededBy,
} from './refresh-log.ts';
import { isBlocked, recordBlockedRefresh, recordRefreshNotBlocked } from '../connector-status/store-blocks.ts';
import { askedConnectors } from '../stores/chosen-stores.ts';
import { keepStoreAnswer } from './store-answer.ts';

/** An answer with fewer than this share of the last successful refresh's Listings is refused. */
const MIN_SHARE_OF_LAST = 0.8;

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

/** Another run is refreshing this Store: the Store is not asked a second time meanwhile. */
export class RefreshRunningError extends NotRefreshableError {}

/** A refresh by hand is refused for a Store refreshed successfully this recently (ADR-0010). */
export const MIN_HOURS_BETWEEN_HAND_REFRESHES = 24;

/** The Store was refreshed successfully in the last 24 hours, so asking it again by hand is refused. */
export class RefreshedRecentlyError extends NotRefreshableError {}

const nothingToRefresh = (connector: Connector, known: number): boolean => connector.knownListingsOnly === true && known === 0;

type RefreshDeps = Pick<AppDeps, 'db' | 'clock' | 'priceSources'>;
type RangeConnector = Connector & Required<Pick<Connector, 'fetchRange'>>;

export async function refreshCatalogue(deps: RefreshDeps, store: string): Promise<RefreshedCatalogue> {
  const connector = deps.priceSources.connectors.find((c) => c.store === store);
  if (!connector?.fetchRange) throw new NotRefreshableError(`No Catalogue refresh for "${store}"`);
  const release = lockStoreRefresh(deps.db, connector.store);
  if (!release) throw new RefreshRunningError(`"${store}" is already being refreshed`);
  try {
    return await refreshLocked(deps, connector as RangeConnector);
  } finally {
    release();
  }
}

/**
 * The refresh the command runs (`npm run refresh:catalogue`): as `refreshCatalogue`, but a Store
 * refreshed successfully in the last 24 hours is refused, with when it may be refreshed again.
 */
export async function refreshByHand(deps: RefreshDeps, store: string): Promise<RefreshedCatalogue> {
  const last = isStoreCode(store) ? lastSuccessfulRefresh(deps.db, store) : undefined;
  if (last) {
    const allowedAt = new Date(new Date(last.at).getTime() + MIN_HOURS_BETWEEN_HAND_REFRESHES * 3_600_000);
    if (deps.clock.now() < allowedAt) {
      throw new RefreshedRecentlyError(
        `"${store}" was refreshed successfully in the last ${MIN_HOURS_BETWEEN_HAND_REFRESHES} hours (${last.at}); it can be refreshed again from ${allowedAt.toISOString()}`,
      );
    }
  }
  return refreshCatalogue(deps, store);
}

/** The refresh itself, for a caller that holds the Store's lock. */
async function refreshLocked({ db, clock }: RefreshDeps, connector: RangeConnector): Promise<RefreshedCatalogue> {
  if (isBlocked(db, connector.store)) {
    throw new NotRefreshableError(`"${connector.store}" has blocked us: nothing is asked of it but a daily health check until that succeeds`);
  }
  const known = listingRefsOfStore(db, connector.store);
  if (nothingToRefresh(connector, known.length)) {
    throw new NotRefreshableError(`No Listings of "${connector.store}" to re-price yet`);
  }

  // The refresh is dated by when it began, though asking a Store takes many minutes: what a
  // Connector sees of a Listing meanwhile (a Price check, the live Jumbo search) is newer.
  const startedAt = clock.now();
  try {
    const unpriced = new Set<string>();
    const answer = oncePerListing(await connector.fetchRange(known, (id) => unpriced.add(id)));
    // Only priced Listings count, so that a Store that stops giving prices is refused too.
    refuseShortAnswer(db, connector.store, answer.length);
    const refreshed = write(db, connector.store, answer, unpriced, startedAt);
    markConnectorWorking(db, connector.store);
    recordRefreshNotBlocked(db, connector.store);
    return refreshed;
  } catch (error) {
    const { message } = error as Error;
    const kind: RefreshErrorKind = failureKind(error);
    recordRefreshFailure(db, connector.store, startedAt, kind, message);
    if (kind === 'blocked') recordBlockedRefresh(db, connector.store, clock.now());
    markConnectorBroken(db, connector.store, message, clock.now());
    throw new CatalogueRefreshError(message, kind);
  }
}

/** How one Store's part in a refresh of every Store went. */
export type StoreRefreshResult =
  | RefreshedCatalogue
  | { store: StoreCode; error: string; kind: RefreshErrorKind }
  | { store: StoreCode; skipped: string };

/**
 * Refreshes every Store that can be, one after another; one that fails does not stop the rest.
 * `refresh` is what each Store gets: the commands pass `refreshByHand`.
 */
export async function refreshAllCatalogues(deps: RefreshDeps, refresh = refreshCatalogue): Promise<StoreRefreshResult[]> {
  const results: StoreRefreshResult[] = [];
  for (const { store, fetchRange } of deps.priceSources.connectors) {
    if (fetchRange) results.push(await resultOf(store, () => refresh(deps, store)));
  }
  return results;
}

async function resultOf(store: StoreCode, refresh: () => Promise<RefreshedCatalogue>): Promise<StoreRefreshResult> {
  try {
    return await refresh();
  } catch (error) {
    if (error instanceof NotRefreshableError) return { store, skipped: error.message };
    if (error instanceof CatalogueRefreshError) return { store, error: error.message, kind: error.kind };
    throw error;
  }
}

/** As `StoreRefreshResult`, or what another run brought while this one waited for it. */
export type FirstRefreshResult = StoreRefreshResult | { store: StoreCode; listings: number; byAnotherRun: true };

/** How often the first refresh looks whether another run is done with a Store. */
const WAIT_FOR_OTHER_RUN_MS = 5000;

/**
 * The refresh an update runs once the new version is up (#81): every Store that has never been
 * refreshed successfully, one after another, so running the update again repeats nothing. The
 * scheduler may be filling a Store of a new install meanwhile: this waits for that run and gives
 * its outcome instead of asking the Store again, also after a block. `report` hears of each Store
 * as soon as it is done.
 */
export async function refreshNeverRefreshed(
  deps: RefreshDeps & Pick<AppDeps, 'sleep'>,
  report: (result: FirstRefreshResult) => void = () => {},
): Promise<FirstRefreshResult[]> {
  const before = attemptMark(deps.db);
  const results: FirstRefreshResult[] = [];
  for (const connector of deps.priceSources.connectors) {
    if (!connector.fetchRange) continue;
    const result = await firstRefresh(deps, connector as RangeConnector, before);
    results.push(result);
    report(result);
  }
  return results;
}

async function firstRefresh(
  deps: RefreshDeps & Pick<AppDeps, 'sleep'>,
  connector: RangeConnector,
  before: number,
): Promise<FirstRefreshResult> {
  const { db, sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)) } = deps;
  const { store } = connector;
  for (;;) {
    if (succeededBy(db, store, before)) return { store, skipped: 'Already refreshed' };

    const release = lockStoreRefresh(db, store);
    if (!release) {
      await sleep(WAIT_FOR_OTHER_RUN_MS);
      continue;
    }
    try {
      // An attempt recorded since this run began is another run's.
      const theirs = latestAttemptSince(db, store, before);
      if (!theirs) return await resultOf(store, () => refreshLocked(deps, connector));
      if (theirs.error === null) return { store, listings: theirs.listings!, byAnotherRun: true };
      return { store, error: theirs.error, kind: theirs.kind! };
    } finally {
      release();
    }
  }
}

/**
 * The Stores that can be refreshed now, in the Connectors' order, with what the schedule asks of
 * each. A Store another run is refreshing cannot.
 */
export function refreshableStores(deps: Pick<AppDeps, 'db' | 'priceSources'>): Array<{
  store: StoreCode;
  empty: boolean;
  lastAttempt: StoreRefreshStatus['lastAttempt'];
  firstAttemptAt: string | null;
  catchUpSince: string | null;
}> {
  const { db } = deps;
  const statuses = refreshStatuses(db);
  return askedConnectors(deps).flatMap((connector) => {
    const { store, fetchRange } = connector;
    const known = listingRefsOfStore(db, store).length;
    if (!fetchRange || nothingToRefresh(connector, known) || isBeingRefreshed(db, store)) return [];
    const lastAttempt = statuses.find((status) => status.store === store)?.lastAttempt ?? null;
    return [{ store, empty: known === 0, lastAttempt, firstAttemptAt: firstAttemptAt(db, store), catchUpSince: catchUpSince(db, store) }];
  });
}

function isBeingRefreshed(db: Database, store: StoreCode): boolean {
  const release = lockStoreRefresh(db, store);
  release?.();
  return !release;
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

/** The whole answer in one transaction. */
function write(
  db: Database,
  store: StoreCode,
  listings: readonly SourceListing[],
  unpriced: ReadonlySet<string>,
  seenAt: Date,
): RefreshedCatalogue {
  return transaction(db, () => {
    forgetFrozenPriceHistory(db, store);
    const created = keepStoreAnswer(db, listings, seenAt, { rematch: true }).created.length;
    for (const storeListingId of unpriced) markSoldWithoutPrice(db, { store, storeListingId }, seenAt);
    recordRefreshSuccess(db, store, seenAt, listings.length);
    return { store, listings: listings.length, created, updated: listings.length - created };
  });
}
