/**
 * The daily Offer fetch: each Connector in turn refreshes the household's Listings at its Store
 * (every Listing ever put on the List or Watched, and its matches at that Store). Connectors run one after
 * another and each spaces its own requests at least 1 s apart (PoliteHttp). A failing Connector
 * is reported and leaves its last prices and Offers in place; the others still run. Idempotent:
 * a re-run on the same day replaces the day's Price history point and the Offers.
 *
 * Alert evaluation runs last, over what is now stored: the result's `watchedOnOffer`. Then the
 * ntfy push goes out for it (`push`).
 */
import type { AppDeps } from '../../deps.ts';
import type { ListingRef } from '../../price-sources/price-source.ts';
import type { StoreCode } from '../../stores.ts';
import { findListingById } from '../catalogue/listings.ts';
import { otherPackSizeListings, productListings } from '../catalogue/products.ts';
import { householdListingIds } from '../list/running-list.ts';
import { type PushResult, pushOfferAlert } from '../watches/offer-push.ts';
import { type WatchedProduct, watchedProducts, watchedProductsOnOffer } from '../watches/watches.ts';
import { refreshFromConnector } from './connector-refresh.ts';

export type ConnectorFetchResult =
  | { store: StoreCode; ok: true; listings: number; offers: number }
  | { store: StoreCode; ok: false; error: string };

export interface OfferFetchResult {
  connectors: ConnectorFetchResult[];
  /** The Watched Products on Offer today, after the fetch. */
  watchedOnOffer: WatchedProduct[];
  push: PushResult;
}

export async function fetchOffersDaily(deps: AppDeps): Promise<OfferFetchResult> {
  const refs = householdListingRefs(deps);
  const connectors: ConnectorFetchResult[] = [];
  for (const connector of deps.priceSources.connectors) {
    try {
      connectors.push({ store: connector.store, ok: true, ...(await refreshFromConnector(deps, connector, refs)) });
    } catch (error) {
      connectors.push({ store: connector.store, ok: false, error: (error as Error).message });
    }
  }
  const watchedOnOffer = watchedProductsOnOffer(deps.db, deps.clock.now());
  return { connectors, watchedOnOffer, push: await pushOfferAlert(deps, watchedOnOffer) };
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
