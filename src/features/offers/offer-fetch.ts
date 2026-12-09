/**
 * The daily Offer fetch: each Connector in turn refreshes the household's Listings at its Store
 * (every Listing ever put on the List, and its matches at that Store). Connectors run one after
 * another and each spaces its own requests at least 1 s apart (PoliteHttp). A failing Connector
 * is reported and leaves its last prices and Offers in place; the others still run. Idempotent:
 * a re-run on the same day replaces the day's Price history point and the Offers.
 */
import type { AppDeps } from '../../deps.ts';
import type { ListingRef } from '../../price-sources/price-source.ts';
import type { StoreCode } from '../../stores.ts';
import { productListings } from '../catalogue/products.ts';
import { householdListingIds } from '../list/running-list.ts';
import { refreshFromConnector } from './connector-refresh.ts';

export type ConnectorFetchResult =
  | { store: StoreCode; ok: true; listings: number; offers: number }
  | { store: StoreCode; ok: false; error: string };

export interface OfferFetchResult {
  connectors: ConnectorFetchResult[];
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
  return { connectors };
}

/** Every Listing of every Product the household has put on the List, once each. */
function householdListingRefs({ db }: AppDeps): ListingRef[] {
  const seen = new Set<number>();
  const refs: ListingRef[] = [];
  for (const id of householdListingIds(db)) {
    for (const listing of productListings(db, id)) {
      if (seen.has(listing.id)) continue;
      seen.add(listing.id);
      refs.push({ store: listing.store.code, storeListingId: listing.storeListingId });
    }
  }
  return refs;
}
