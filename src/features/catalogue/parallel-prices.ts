/**
 * Fetched and hand-entered prices side by side (#33). A Listing can carry both: the price a price
 * source reported (`prices.fetched`, dated by the last time a source saw it) and the price the
 * shopper typed in (`prices.handEntered`, dated by when it was typed). Entering one never changes
 * the other. See "Hand-entered prices" in the README for the data model.
 */
import type { Listing } from './listings.ts';
import { unitPrice } from './pack-size.ts';

/** A price is stale when it is more than this many days old; both kinds use the same limit. */
export const STALE_AFTER_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export function isOlderThanStaleLimit(at: string, now: Date): boolean {
  return now.getTime() - Date.parse(at) > STALE_AFTER_DAYS * DAY_MS;
}

/**
 * The Listing priced for comparison: the freshest price that is not stale; when both are stale,
 * the freshest of them (it is still compared, and shown as stale). On a tie the fetched price wins.
 */
export function atComparisonPrice(listing: Listing, now: Date): Listing {
  const { fetched, handEntered } = listing.prices;
  if (!fetched || !handEntered) return listing;
  const candidates = [
    { kind: 'fetched' as const, at: fetched.at, stale: isOlderThanStaleLimit(fetched.at, now) },
    { kind: 'hand_entered' as const, at: handEntered.at, stale: isOlderThanStaleLimit(handEntered.at, now) },
  ];
  const fresh = candidates.filter((c) => !c.stale);
  const pool = fresh.length > 0 ? fresh : candidates;
  const best = pool.reduce((a, b) => (Date.parse(b.at) > Date.parse(a.at) ? b : a));
  return withUsedPrice(listing, best.kind);
}

/** The Listing with the given one of its prices as the price it is compared with. */
export function withUsedPrice(listing: Listing, used: 'fetched' | 'hand_entered'): Listing {
  const price = used === 'fetched' ? listing.prices.fetched : listing.prices.handEntered;
  if (!price) return listing;
  return {
    ...listing,
    usedPrice: used,
    priceCents: price.priceCents,
    unitPrice: listing.packSize ? unitPrice(price.priceCents, listing.packSize) : null,
  };
}

/** A price as shown to the shopper: with its date and whether it is stale at `now`. */
export interface PriceView {
  priceCents: number;
  /** When a source last saw it, or when the shopper typed it in (ISO 8601). */
  at: string;
  stale: boolean;
}

export interface PricesView {
  fetched: PriceView | null;
  handEntered: PriceView | null;
}

export function pricesView(listing: Listing, now: Date): PricesView {
  const view = (price: Listing['prices']['fetched']): PriceView | null =>
    price && { priceCents: price.priceCents, at: price.at, stale: isOlderThanStaleLimit(price.at, now) };
  return { fetched: view(listing.prices.fetched), handEntered: view(listing.prices.handEntered) };
}

/** Whether the price the Listing is compared with is stale at `now`. */
export function usedPriceIsStale(listing: Listing, now: Date): boolean {
  const view = pricesView(listing, now);
  return (listing.usedPrice === 'fetched' ? view.fetched : view.handEntered)?.stale ?? false;
}
