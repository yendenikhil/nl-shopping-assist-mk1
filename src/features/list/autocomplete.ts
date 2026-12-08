/**
 * Autocomplete for adding Items (spec stories 3–5). Fuzzy text only, no LLM (ADR-0004).
 * Products from Items added before (still on the List, removed or bought) rank above every
 * other catalogue result; within each group the catalogue search order holds. An unbranded
 * query like "melk bio" simply yields the top few candidate Products across brands, and the
 * shopper picks one exact variant to add.
 */
import type { Database } from '../../db/database.ts';
import type { Listing } from '../catalogue/listings.ts';
import { searchListings } from '../catalogue/search.ts';

/** How many candidate Products autocomplete offers: a phone screen's worth. */
export const SUGGESTION_LIMIT = 8;

export interface Suggestion extends Listing {
  /** True when this Product was on the List before (now or in the past). */
  previouslyAdded: boolean;
}

export function autocomplete(db: Database, query: string, limit = SUGGESTION_LIMIT): Suggestion[] {
  const matches = searchListings(db, query, Number.POSITIVE_INFINITY);
  if (matches.length === 0) return [];

  const added = previouslyAddedListingIds(db);
  const suggestions = matches.map((listing) => ({ ...listing, previouslyAdded: added.has(listing.id) }));
  return [
    ...suggestions.filter((s) => s.previouslyAdded),
    ...suggestions.filter((s) => !s.previouslyAdded),
  ].slice(0, limit);
}

/** Every Product that has been an Item, including removed and bought ones. */
function previouslyAddedListingIds(db: Database): Set<number> {
  const rows = db.prepare('SELECT DISTINCT listing_id FROM items').all() as unknown as Array<{ listing_id: number }>;
  return new Set(rows.map((r) => r.listing_id));
}
