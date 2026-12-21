/**
 * Fuzzy search over all Stores' Listings by name or brand (the brand is the start of the name).
 * Every query word must match a word of the name: exactly, as a word start, inside a word, or
 * with a small typo. Candidates come from SQL on each word's first three letters, so a typo in
 * those letters is not tolerated; scoring and ranking happen here.
 */
import type { Database } from '../../db/database.ts';
import { STORE_CODES, type StoreCode } from '../../stores.ts';
import { findListingsContainingAll, type Listing, toListing } from './listings.ts';
import { soldNowCheck } from './products.ts';
import { searchTokens } from './search-text.ts';

const CANDIDATE_PREFIX_LENGTH = 3;

/** Ranked Listings the Stores sell now: what is no longer sold is not offered (#75). */
export function searchListings(db: Database, query: string, limit = 50, stores: readonly StoreCode[] = STORE_CODES): Listing[] {
  const tokens = searchTokens(query);
  if (tokens.length === 0) return [];

  const fragments = [...new Set(tokens.map((t) => t.slice(0, CANDIDATE_PREFIX_LENGTH)))];
  const ranked = findListingsContainingAll(db, fragments, stores)
    .map((row) => ({ row, score: matchScore(tokens, row.search_text.split(' ')) }))
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score || a.row.name.length - b.row.name.length || a.row.price_cents - b.row.price_cents);

  const sold = soldNowCheck(db);
  const found: Listing[] = [];
  for (const { row } of ranked) {
    if (found.length >= limit) break;
    const listing = toListing(row);
    if (sold(listing)) found.push(listing);
  }
  return found;
}

/** Average of each query word's best match against the name's words; 0 if any word misses. */
function matchScore(tokens: readonly string[], words: readonly string[]): number {
  let total = 0;
  for (const token of tokens) {
    const best = Math.max(0, ...words.map((word) => wordScore(token, word)));
    if (best === 0) return 0;
    total += best;
  }
  return total / tokens.length;
}

function wordScore(token: string, word: string): number {
  if (word === token) return 1;
  if (word.startsWith(token)) return 0.9;
  if (token.length >= 3 && word.includes(token)) return 0.6;
  const allowedTypos = token.length >= 8 ? 2 : token.length >= 4 ? 1 : 0;
  if (allowedTypos === 0) return 0;
  const distance = Math.min(editDistance(token, word), editDistance(token, word.slice(0, token.length)));
  return distance <= allowedTypos ? 0.7 - 0.1 * distance : 0;
}

/** Levenshtein distance. */
export function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const substitution = (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1);
      current.push(Math.min((previous[j] ?? 0) + 1, (current[j - 1] ?? 0) + 1, substitution));
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}
