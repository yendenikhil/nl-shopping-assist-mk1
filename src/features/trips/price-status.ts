/**
 * Whether an option's price is the Usual price or on Offer, so the shopper recognises a real Offer. It
 * compares what one item actually costs at the Item's quantity (the Effective price, so Offers
 * count) with the Listing's Usual price from its Price history. Having an Offer is neither needed
 * nor enough: an Offer that only brings a raised shelf price back to the Usual price is not on Offer, and neither is
 * a multi-buy Offer the quantity does not reach; a price drop without a known Offer is on Offer.
 */

export type PriceStatus = 'normal' | 'on_offer';

/** On Offer means paying at least this much less than the usual price. */
export const ON_OFFER_MIN_DROP_PERCENT = 5;

export function priceStatus(effectivePriceCents: number, quantity: number, usualPriceCents: number): PriceStatus {
  const onOffer = effectivePriceCents * 100 <= usualPriceCents * quantity * (100 - ON_OFFER_MIN_DROP_PERCENT);
  return onOffer ? 'on_offer' : 'normal';
}
