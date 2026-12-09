/**
 * The daily Offer fetch: each Connector in turn refreshes the household's Listings at its Store
 * (every Listing ever put on the List or Watched, and its matches at that Store). Connectors run one after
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
import { markConnectorBroken, markConnectorWorking } from '../connector-status/connector-status.ts';
import { findListingById } from '../catalogue/listings.ts';
import { otherPackSizeListings, productListings } from '../catalogue/products.ts';
import { householdListingIds } from '../list/running-list.ts';
import { type PushResult, pushOfferAlert } from '../watches/offer-push.ts';
import { type WatchedProduct, watchedProducts, watchedProductsOnOffer } from '../watches/watches.ts';
import { refreshFromConnector } from './connector-refresh.ts';
import { replaceFolder } from './offer-folder.ts';

export type ConnectorFetchResult =
  | { store: StoreCode; ok: true; listings: number; offers: number }
  | { store: StoreCode; ok: false; error: string };

/** The outcome of a Store's Offer folder fetch; only Connectors that have a folder appear. */
export type FolderFetchResult = { store: StoreCode; ok: true; offers: number } | { store: StoreCode; ok: false; error: string };

export interface OfferFetchResult {
  connectors: ConnectorFetchResult[];
  folders: FolderFetchResult[];
  /** The Watched Products on Offer today, after the fetch. */
  watchedOnOffer: WatchedProduct[];
  push: PushResult;
}

export async function fetchOffersDaily(deps: AppDeps): Promise<OfferFetchResult> {
  const refs = householdListingRefs(deps);
  const connectors: ConnectorFetchResult[] = [];
  const folders: FolderFetchResult[] = [];
  for (const connector of deps.priceSources.connectors) {
    let refreshed = true;
    try {
      connectors.push({ store: connector.store, ok: true, ...(await refreshFromConnector(deps, connector, refs)) });
    } catch (error) {
      refreshed = false;
      connectors.push({ store: connector.store, ok: false, error: (error as Error).message });
    }
    if (connector.fetchOfferFolder) folders.push(await fetchFolder(deps, connector, refreshed));
  }
  const watchedOnOffer = watchedProductsOnOffer(deps.db, deps.clock.now());
  return { connectors, folders, watchedOnOffer, push: await pushOfferAlert(deps, watchedOnOffer) };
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
    return { store: connector.store, ok: false, error: (error as Error).message };
  }
}

/**
 * Every Listing of every Product the household has put on the List or Watches, once each. A
 * Watched Product need not be on any Item: e.g. a bigger pack bought through an Upsize suggestion.
 */
function householdListingRefs({ db, clock }: AppDeps): ListingRef[] {
  const seen = new Set<number>();
  const refs: ListingRef[] = [];
  const watchedIds = watchedProducts(db, clock.now()).map((product) => product.listingId);
  const listed = householdListingIds(db);
  // Upsize suggestions compare with other Pack sizes of the same good, so those need today's Offers too.
  const otherPacks = listed.flatMap((id) => {
    const productId = findListingById(db, id)?.productId ?? null;
    return productId === null ? [] : otherPackSizeListings(db, productId).map((listing) => listing.id);
  });
  for (const id of [...listed, ...otherPacks, ...watchedIds]) {
    for (const listing of productListings(db, id)) {
      if (seen.has(listing.id)) continue;
      seen.add(listing.id);
      refs.push({ store: listing.store.code, storeListingId: listing.storeListingId });
    }
  }
  return refs;
}
