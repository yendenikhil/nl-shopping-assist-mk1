/**
 * Live refresh: before Validation compares prices, fetch current prices and Offers for the List's
 * Listings from the Stores' Connectors, so the Trip isn't planned on yesterday's Baseline
 * catalogue. The Connectors are different Stores' servers, so they run side by side.
 *
 * Best effort: when a Connector fails, nothing of its Store is written, Validation carries on
 * with the last known prices, and the Store is marked "Connector broken". A Connector that has
 * not answered within the timeout counts as failed, so Validation stays responsive.
 */
import type { AppDeps } from '../../deps.ts';
import type { ListingRef } from '../../price-sources/price-source.ts';
import { refreshFromConnector } from '../offers/connector-refresh.ts';

/** How long Validation waits for the Connectors. */
export const LIVE_REFRESH_TIMEOUT_MS = 10_000;

export async function refreshListingsLive(deps: AppDeps, refs: readonly ListingRef[]): Promise<void> {
  const timeoutMs = deps.liveRefreshTimeoutMs ?? LIVE_REFRESH_TIMEOUT_MS;
  await Promise.all(
    deps.priceSources.connectors.map(async (connector) => {
      try {
        await refreshFromConnector(deps, connector, refs, { timeoutMs });
      } catch (error) {
        console.warn(`Live refresh at ${connector.store} failed, using the last known prices: ${(error as Error).message}`);
      }
    }),
  );
}
