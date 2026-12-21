/**
 * The Price check: fetch current prices and Offers for the given Listings from the Stores'
 * Connectors, so a Trip isn't planned on last week's Catalogue. The Connectors are
 * different Stores' servers, so they run side by side; each is asked in batches of its declared
 * size, in the order the refs are given, and each batch is written as it arrives.
 *
 * Best effort: each Store has a time budget. When it runs out, the batches already written stay
 * and the rest keep their last known prices. A Store is marked "Connector broken" only when it
 * failed outright (an error, a block, or not one batch answered in time).
 */
import type { AppDeps } from '../../deps.ts';
import { allStores, findListingById, findListingIdByStoreId, type Listing } from '../catalogue/listings.ts';
import type { ListingRef } from '../../price-sources/price-source.ts';
import type { StoreRef } from '../../stores.ts';
import { askedConnectors } from '../stores/chosen-stores.ts';
import { refreshFromConnector } from '../offers/connector-refresh.ts';

/** How long Validation and the Trip's Price check wait for each Store. */
export const PRICE_CHECK_TIMEOUT_MS = 10_000;

/** A Listing fetched live this recently is not asked for again (ADR-0010). */
export const RECENT_LIVE_MS = 15 * 60_000;

/** A Store's time budget, given how many batches its refs make. */
export type PriceCheckBudget = (batches: number) => number;

/** Validation and the Trip's Price check: a fixed 10 s for each Store (`priceCheckTimeoutMs` in tests). */
export function validationBudget(deps: Pick<AppDeps, 'priceCheckTimeoutMs'>): PriceCheckBudget {
  return () => deps.priceCheckTimeoutMs ?? PRICE_CHECK_TIMEOUT_MS;
}

/** The List's Price check: 10 s plus 1.5 s for each batch after the first, at most 30 s. */
export const listPriceCheckBudget: PriceCheckBudget = (batches) =>
  Math.min(PRICE_CHECK_TIMEOUT_MS + 1_500 * Math.max(0, batches - 1), 30_000);

/** What one Store's Price check got through: Listings checked, and those left at their last known prices. */
export interface StorePriceCheck {
  store: StoreRef;
  checked: number;
  unchecked: number;
}

/**
 * Checks the prices of these Listings at every Store with a Connector and says, per Store, how
 * many were checked. `budget` defaults to Validation's fixed one.
 */
export async function checkPrices(
  deps: AppDeps,
  refs: readonly ListingRef[],
  { budget = validationBudget(deps) }: { budget?: PriceCheckBudget } = {},
): Promise<StorePriceCheck[]> {
  const names = new Map(allStores(deps.db).map((store) => [store.code, store.name]));
  const cutoff = deps.clock.now().getTime() - RECENT_LIVE_MS;
  const isRecentlyLive = (ref: ListingRef) => {
    const id = findListingIdByStoreId(deps.db, ref.store, ref.storeListingId);
    const liveAt = id === undefined ? undefined : findListingById(deps.db, id)?.liveAt;
    return liveAt != null && new Date(liveAt).getTime() > cutoff;
  };
  const toAsk = refs.filter((ref) => !isRecentlyLive(ref));
  return Promise.all(
    askedConnectors(deps).map(async (connector) => {
      const left = refs.filter((ref) => ref.store === connector.store).length - toAsk.filter((ref) => ref.store === connector.store).length;
      const result = await refreshFromConnector(deps, connector, toAsk, { budgetMs: budget });
      // A Listing left out has a live price already: it counts as checked.
      const { error } = result;
      const checked = result.checked + left;
      const unchecked = result.unchecked;
      if (error) console.warn(`Price check at ${connector.store} failed, using the last known prices: ${error}`);
      return { store: { code: connector.store, name: names.get(connector.store) ?? connector.store }, checked, unchecked };
    }),
  );
}

/** The most Listings one refresh asks about: a screen of search results, not a crawl. */
export const MAX_LISTINGS_PER_REFRESH = 50;

/**
 * Refreshes these Listings live, e.g. what search shows (#41), and returns them as they are now.
 * Unknown ids are skipped. Best effort, like Validation's Price check.
 */
export async function refreshListingsById(deps: AppDeps, listingIds: readonly number[]): Promise<Listing[]> {
  const found = () => listingIds.flatMap((id) => findListingById(deps.db, id) ?? []);
  const refs = found().map((listing) => ({ store: listing.store.code, storeListingId: listing.storeListingId }));
  await checkPrices(deps, refs);
  return found();
}
