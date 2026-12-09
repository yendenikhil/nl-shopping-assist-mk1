/**
 * Autocomplete for adding Items (spec stories 3-5). Fuzzy text only, no LLM (ADR-0004).
 * It offers candidate Products, one per Product however many Stores sell it, each with its
 * Listings (so the shopper sees every Store's price). Products added before (still on the List,
 * removed or bought) rank above every other result; within each group the catalogue search order
 * holds. An unbranded query like "melk bio" yields the top few candidate Products across brands,
 * and the shopper picks one exact variant to add.
 *
 * A candidate is not a Suggestion (GLOSSARY): Upsize and Multi-buy suggestions belong to
 * Validation (src/features/trips/suggestions.ts).
 */
import type { Database } from '../../db/database.ts';
import type { Listing } from '../catalogue/listings.ts';
import { searchListings } from '../catalogue/search.ts';
import { groupByProduct } from '../matching/products.ts';
import { everAddedListingIds } from './running-list.ts';

/** How many candidate Products autocomplete offers: a phone screen's worth. */
export const CANDIDATE_LIMIT = 8;

/**
 * A candidate Product. It carries its cheapest Listing's fields (`id` is what adding it puts on
 * the List), plus all the Product's Listings, cheapest first.
 */
export interface Candidate extends Listing {
  /** True when this Product was on the List before (now or in the past), through any of its Listings. */
  previouslyAdded: boolean;
  listings: Listing[];
}

export function autocomplete(db: Database, query: string, limit = CANDIDATE_LIMIT): Candidate[] {
  const matches = searchListings(db, query, Number.POSITIVE_INFINITY);
  if (matches.length === 0) return [];

  const added = everAddedListingIds(db);
  const candidates = groupByProduct(db, matches).map((group): Candidate => ({
    ...group.listings[0]!,
    previouslyAdded: group.listings.some((listing) => added.has(listing.id)),
    listings: group.listings,
  }));
  return [...candidates.filter((c) => c.previouslyAdded), ...candidates.filter((c) => !c.previouslyAdded)].slice(0, limit);
}
