/** Search over all Stores' Listings by name or brand (the brand is the start of the name). */
import type { Database } from '../../db/database.ts';
import { findListingsContainingAll, type Listing, toListing } from './listings.ts';
import { searchTokens } from './search-text.ts';

export function searchListings(db: Database, query: string, limit = 50): Listing[] {
  const tokens = searchTokens(query);
  if (tokens.length === 0) return [];
  return findListingsContainingAll(db, tokens).slice(0, limit).map(toListing);
}
