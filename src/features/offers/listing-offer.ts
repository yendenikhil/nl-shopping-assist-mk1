/**
 * The Offer a Listing shows wherever Listings are shown (search, autocomplete, the List): its best
 * running Offer for the quantity, and whether that makes it On Offer (GLOSSARY: judged on the
 * Effective price against the Usual price, as in Validation). Offers from the Offer folders count
 * here, whatever the household tracks.
 */
import type { Database } from '../../db/database.ts';
import type { Listing } from '../catalogue/listings.ts';
import { usualPriceCents } from '../catalogue/price-history.ts';
import { bestOffer, effectivePriceCents } from '../trips/effective-price.ts';
import { priceStatus } from '../trips/price-status.ts';
import { type Offer, runningOffersByListing } from './offers.ts';

/** An Offer as shown on a Listing: the Offer's terms (no Listing id) and whether it makes the Listing On Offer. */
export type ListingOffer = Omit<Offer, 'listingId'> & { onOffer: boolean };

/** Reads the running Offers once, then answers for any Listing. `quantity` defaults to 1. */
export function listingOfferLookup(db: Database, now: Date) {
  const offers = runningOffersByListing(db, now);
  return (listing: Pick<Listing, 'id' | 'priceCents'>, quantity = 1): ListingOffer | null => {
    const best = bestOffer(listing, quantity, offers.get(listing.id) ?? []);
    if (!best) return null;
    const { listingId: _listingId, ...terms } = best;
    const usual = usualPriceCents(db, listing.id, now) ?? listing.priceCents;
    return { ...terms, onOffer: priceStatus(effectivePriceCents(listing, quantity, best), quantity, usual) === 'on_offer' };
  };
}
