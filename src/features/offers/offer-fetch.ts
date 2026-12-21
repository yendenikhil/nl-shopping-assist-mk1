/**
 * The daily Offer fetch: each Connector in turn refreshes the household's Listings at its Store
 * (every Listing ever put on the List, and its matches at that Store). Connectors run one after
 * another and each spaces its own requests at least 1 s apart (PoliteHttp). A failing Connector
 * is reported and leaves its last prices and Offers in place; the others still run. Idempotent:
 * a re-run on the same day replaces the day's Price history point and the Offers.
 *
 * A Connector that has an Offer folder (#58) then also fetches it, whatever the household buys
 * (offer-folder.ts): `folders` reports each outcome.
 *
 * Alert evaluation runs last, over what is now stored: the result's `watchedOnOffer`. Then the
 * ntfy push goes out for it (`push`).
 */
import type { AppDeps } from '../../deps.ts';
import { transaction } from '../../db/database.ts';
import type { Connector, ListingRef } from '../../price-sources/price-source.ts';
import type { StoreCode } from '../../stores.ts';
import { recordBlock } from '../connector-status/store-blocks.ts';
import { type FailureKind, failureKind } from '../../price-sources/store-answers.ts';
import { markConnectorBroken, markConnectorWorking } from '../connector-status/connector-status.ts';
import { findListingById } from '../catalogue/listings.ts';
import { otherPackSizeListings, productListings } from '../catalogue/products.ts';
import { householdIds, requestedHousehold } from '../households/households.ts';
import { householdDay } from '../catalogue/price-history.ts';
import { householdListingIds } from '../list/running-list.ts';
import { type PushResult, pushOfferAlert } from '../watches/offer-push.ts';
import { type WatchedProduct, watchedProductsOnOffer } from '../watches/watches.ts';
import { refreshFromConnector } from './connector-refresh.ts';
import { networkFailuresOn, recordOfferFetch } from './offer-fetch-outcomes.ts';
import { askedConnectors } from '../stores/chosen-stores.ts';
import { replaceFolder } from './offer-folder.ts';

export type ConnectorFetchResult =
  | { store: StoreCode; ok: true; listings: number; offers: number }
  | { store: StoreCode; ok: false; error: string; kind: FailureKind };

/** The outcome of a Store's Offer folder fetch; only Connectors that have a folder appear. */
export type FolderFetchResult =
  | { store: StoreCode; ok: true; offers: number }
  | { store: StoreCode; ok: false; error: string; kind: FailureKind };

export interface OfferFetchResult {
  connectors: ConnectorFetchResult[];
  folders: FolderFetchResult[];
  /** The current Household's Watched Products on Offer today, after the fetch. */
  watchedOnOffer: WatchedProduct[];
  /** What became of the current Household's push. */
  push: PushResult;
  /** The same for every Household of the Installation: each is alerted at its own ntfy topic. */
  households: Array<{ householdId: number; watchedOnOffer: WatchedProduct[]; push: PushResult }>;
}

export interface OfferFetchOptions {
  /** The retry of the day's fetch: only the Stores that failed on the network are asked again. */
  retry?: boolean;
}

export async function fetchOffersDaily(deps: AppDeps, { retry = false }: OfferFetchOptions = {}): Promise<OfferFetchResult> {
  const refs = householdListingRefs(deps);
  const connectors: ConnectorFetchResult[] = [];
  const folders: FolderFetchResult[] = [];
  const today = householdDay(deps.clock.now());
  const failed = networkFailuresOn(deps.db, today);
  for (const connector of askedConnectors(deps)) {
    if (retry && !failed.has(connector.store)) continue;
    const { listings, offers, error, kind } = await refreshFromConnector(deps, connector, refs);
    const refreshed = error === undefined;
    connectors.push(
      refreshed ? { store: connector.store, ok: true, listings, offers } : { store: connector.store, ok: false, error, kind: kind! },
    );
    const folder = connector.fetchOfferFolder ? await fetchFolder(deps, connector, refreshed) : undefined;
    if (folder) folders.push(folder);
    // The Store's outcome of the day: its refresh failing counts first, then its folder.
    const failure = refreshed ? (folder && !folder.ok ? folder.kind : null) : kind!;
    recordOfferFetch(deps.db, connector.store, today, failure);
  }
  const households = [];
  for (const householdId of householdIds(deps.db)) {
    const watchedOnOffer = watchedProductsOnOffer(deps.db, householdId, deps.clock.now());
    households.push({ householdId, watchedOnOffer, push: await pushOfferAlert(deps, householdId, watchedOnOffer) });
  }
  const current = households.find((household) => household.householdId === requestedHousehold()) ?? households[0]!;
  return { connectors, folders, watchedOnOffer: current.watchedOnOffer, push: current.push, households };
}

/**
 * The Store's Offer folder (#58). A failure keeps the last folder and sets "Connector broken". A
 * success clears it only if the Store's household refresh just now did not fail, so one working
 * request does not hide a broken one.
 */
async function fetchFolder({ db, clock }: AppDeps, connector: Connector, refreshed: boolean): Promise<FolderFetchResult> {
  try {
    const offers = await connector.fetchOfferFolder!();
    const stored = transaction(db, () => {
      const count = replaceFolder(db, connector.store, offers, clock.now());
      if (refreshed) markConnectorWorking(db, connector.store);
      return count;
    });
    return { store: connector.store, ok: true, offers: stored };
  } catch (error) {
    markConnectorBroken(db, connector.store, (error as Error).message, clock.now());
    if (failureKind(error) === 'blocked') recordBlock(db, connector.store, clock.now());
    return { store: connector.store, ok: false, error: (error as Error).message, kind: failureKind(error) };
  }
}

/** Every Listing of every Product the household has put on the List (watched), once each. */
function householdListingRefs({ db }: AppDeps): ListingRef[] {
  const seen = new Set<number>();
  const refs: ListingRef[] = [];
  // Every Household's List, each with its own Matches.
  for (const household of householdIds(db)) {
    const listed = householdListingIds(db, household);
    // Upsize suggestions compare with other Pack sizes of the same good, so those need today's Offers too.
    const otherPacks = listed.flatMap((id) => {
      const productId = findListingById(db, id)?.productId ?? null;
      return productId === null ? [] : otherPackSizeListings(db, productId).map((listing) => listing.id);
    });
    for (const id of [...listed, ...otherPacks]) {
      for (const listing of productListings(db, household, id)) {
        if (seen.has(listing.id)) continue;
        seen.add(listing.id);
        refs.push({ store: listing.store.code, storeListingId: listing.storeListingId });
      }
    }
  }
  return refs;
}
