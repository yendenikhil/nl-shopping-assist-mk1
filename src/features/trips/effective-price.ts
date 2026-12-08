/**
 * Effective price (GLOSSARY): what the household would pay for an Item's quantity at a Store.
 * Offers arrive with the Connector tickets (#22); until then it is quantity × shelf price.
 * #22 adds the Listing's running Offer as a parameter here (passed in through the engine's
 * input), so every caller keeps going through this one function.
 */
import type { Listing } from '../catalogue/listings.ts';

export function effectivePriceCents(listing: Pick<Listing, 'priceCents'>, quantity: number): number {
  return listing.priceCents * quantity;
}
