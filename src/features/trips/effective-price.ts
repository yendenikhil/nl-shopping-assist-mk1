/**
 * Effective price (GLOSSARY): what the household would pay for an Item's quantity at a Store,
 * with any Offer applied. It works only on the normalised OfferMechanism, never on a Store's own
 * format, so a new Connector needs only a mapping onto the mechanism.
 *
 * It is what the till charges for exactly `quantity` items. A multi-buy Offer whose free or
 * cheaper items need more than that (1+1 when one is needed) saves nothing here; the multi-buy
 * Offer suggestion proposes the larger quantity (suggestions.ts).
 */
import type { OfferMechanism } from '../../price-sources/price-source.ts';
import type { Listing } from '../catalogue/listings.ts';

export function effectivePriceCents(
  listing: Pick<Listing, 'priceCents'>,
  quantity: number,
  offer?: { mechanism: OfferMechanism } | null,
): number {
  const shelf = listing.priceCents;
  if (!offer) return shelf * quantity;
  const m = offer.mechanism;
  switch (m.kind) {
    case 'straight_price':
      return m.priceCents * quantity;
    case 'n_plus_m_free': {
      // Every full group of buy + free costs `buy` items; the rest are paid in full.
      const group = m.buy + m.free;
      const groups = Math.floor(quantity / group);
      return (groups * m.buy + (quantity - groups * group)) * shelf;
    }
    case 'nth_item_percent_off': {
      // Every nth item is percentOff cheaper; the total is rounded to the nearest cent once.
      const discounted = Math.floor(quantity / m.nth);
      return Math.round(shelf * quantity - discounted * shelf * (m.percentOff / 100));
    }
    case 'n_for_price': {
      const bundles = Math.floor(quantity / m.count);
      return bundles * m.priceCents + (quantity - bundles * m.count) * shelf;
    }
  }
}

/**
 * The Offer that makes `quantity` cheapest, or null when there is none. An Offer that saves
 * nothing at this quantity (1+1 for one) is still returned, so the shopper sees it.
 */
export function bestOffer<T extends { mechanism: OfferMechanism }>(
  listing: Pick<Listing, 'priceCents'>,
  quantity: number,
  offers: readonly T[],
): T | null {
  let best: T | null = null;
  for (const offer of offers) {
    if (!best || effectivePriceCents(listing, quantity, offer) < effectivePriceCents(listing, quantity, best)) best = offer;
  }
  return best;
}
