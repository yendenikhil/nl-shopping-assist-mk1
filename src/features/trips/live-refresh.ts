/**
 * Live refresh: before Validation compares prices, fetch current prices and Offers for the List's
 * Listings from the Stores' Connectors, so the Trip isn't planned on yesterday's Baseline
 * catalogue. There are no Connectors yet, so this does nothing (#22 fills it in).
 *
 * It must stay best effort: when a Connector fails, Validation carries on with the last known
 * prices, so a slow or broken Store never blocks a Trip.
 */
import type { AppDeps } from '../../deps.ts';
import type { ListingRef } from '../../price-sources/price-source.ts';

export async function refreshListingsLive(_deps: AppDeps, _refs: readonly ListingRef[]): Promise<void> {
  // No Connectors yet: the Baseline catalogue is refreshed by the daily import, not live.
}
