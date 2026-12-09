/**
 * The Match review queue (#15, ADR-0002). The import queues a 'pending' Match when its best
 * candidate scored at least REVIEW_THRESHOLD but could not be linked automatically. The user
 * confirms or rejects each pair once; both decisions are remembered, and Matching never proposes
 * a rejected pair again.
 */
import { type Database, transaction } from '../../db/database.ts';
import { findListingById, findListingsOfProducts, type Listing, setListingProduct } from '../catalogue/listings.ts';
import { listItems } from '../list/running-list.ts';
import type { MatchDifference } from './matcher.ts';

export interface PendingMatch {
  id: number;
  score: number;
  /** Why it was not linked automatically. */
  differences: MatchDifference[];
  /** The Listing that might belong to the candidate Product. */
  listing: Listing;
  /** The candidate Product and all its Listings, cheapest first. */
  candidate: { productId: number; listings: Listing[] };
  /** True when the Listing's Product or the candidate Product is on the List. */
  onList: boolean;
}

export interface ReviewQueuePage {
  /** Pending Matches in the whole queue. */
  total: number;
  limit: number;
  offset: number;
  matches: PendingMatch[];
}

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

export class UnknownMatchError extends Error {}
export class MatchNotPendingError extends Error {}

/**
 * A pending Match is still a question only while the candidate Product has no Listing at the
 * Listing's Store (a Product has at most one Listing per Store) and the Listing is not already on it.
 */
const STILL_OPEN = `m.status = 'pending'
  AND l.product_id IS NOT m.product_id
  AND NOT EXISTS (SELECT 1 FROM listings o WHERE o.product_id = m.product_id AND o.store = l.store
    AND o.store_listing_id NOT LIKE 'hand:%')`;

/**
 * One page of the queue, most useful first: Matches touching a Product on the List, then the
 * highest score.
 */
export function reviewQueue(db: Database, limit: number, offset: number): ReviewQueuePage {
  const onList = productIdsOnList(db);
  const placeholders = onList.map(() => '?').join(', ') || 'NULL';
  const onListSql = `(l.product_id IN (${placeholders}) OR m.product_id IN (${placeholders}))`;

  const total = Number(
    db.prepare(`SELECT COUNT(*) AS n FROM matches m JOIN listings l ON l.id = m.listing_id WHERE ${STILL_OPEN}`).get()?.n,
  );
  const rows = db
    .prepare(
      `SELECT m.id, m.listing_id, m.product_id, m.score, m.differences, ${onListSql} AS on_list
       FROM matches m JOIN listings l ON l.id = m.listing_id
       WHERE ${STILL_OPEN}
       ORDER BY on_list DESC, m.score DESC, m.id
       LIMIT ? OFFSET ?`,
    )
    .all(...onList, ...onList, limit, offset) as unknown as MatchRow[];

  const candidates = findListingsOfProducts(db, [...new Set(rows.map((r) => r.product_id))]);
  return {
    total,
    limit,
    offset,
    matches: rows.map((row) => ({
      id: row.id,
      score: row.score,
      differences: JSON.parse(row.differences) as MatchDifference[],
      listing: findListingById(db, row.listing_id) as Listing,
      candidate: { productId: row.product_id, listings: candidates.filter((l) => l.productId === row.product_id) },
      onList: row.on_list === 1,
    })),
  };
}

export interface DecidedMatch {
  id: number;
  status: 'confirmed' | 'rejected';
  listingId: number;
  productId: number;
  decidedAt: string;
}

/**
 * The Listing joins the candidate Product. Its old Product is deleted when no Listing is left on
 * it. 409 (MatchNotPendingError) when the pair was already decided, or when the candidate Product
 * meanwhile has a Listing at the Listing's Store.
 */
export function confirmMatch(db: Database, matchId: number, now: Date): DecidedMatch {
  return transaction(db, () => {
    const match = pendingMatch(db, matchId);
    const listing = findListingById(db, match.listing_id) as Listing;
    const taken = findListingsOfProducts(db, [match.product_id]).some((l) => l.store.code === listing.store.code);
    if (taken) throw new MatchNotPendingError(`That Product already has a Listing at ${listing.store.name}`);

    setListingProduct(db, listing.id, match.product_id);
    if (listing.productId !== null) {
      db.prepare('DELETE FROM products WHERE id = ? AND NOT EXISTS (SELECT 1 FROM listings WHERE product_id = ?)').run(
        listing.productId,
        listing.productId,
      );
    }
    return decide(db, match, 'confirmed', now);
  });
}

/** Remembers that the Listing is not the candidate Product: Matching never proposes the pair again. */
export function rejectMatch(db: Database, matchId: number, now: Date): DecidedMatch {
  return transaction(db, () => decide(db, pendingMatch(db, matchId), 'rejected', now));
}

function pendingMatch(db: Database, matchId: number): { id: number; listing_id: number; product_id: number } {
  const row = db.prepare('SELECT id, listing_id, product_id, status FROM matches WHERE id = ?').get(matchId) as
    | { id: number; listing_id: number; product_id: number; status: string }
    | undefined;
  if (!row) throw new UnknownMatchError(`No Match ${matchId}`);
  if (row.status !== 'pending') throw new MatchNotPendingError(`Match ${matchId} is already ${row.status}`);
  return row;
}

function decide(
  db: Database,
  match: { id: number; listing_id: number; product_id: number },
  status: DecidedMatch['status'],
  now: Date,
): DecidedMatch {
  const decidedAt = now.toISOString();
  db.prepare('UPDATE matches SET status = ?, decided_at = ? WHERE id = ?').run(status, decidedAt, match.id);
  return { id: match.id, status, listingId: match.listing_id, productId: match.product_id, decidedAt };
}

interface MatchRow {
  id: number;
  listing_id: number;
  product_id: number;
  score: number;
  differences: string;
  on_list: number;
}

/** Products of the Items on the List, chosen and fallback. */
function productIdsOnList(db: Database): number[] {
  const listingIds = listItems(db).flatMap((item) =>
    item.kind === 'product' ? [item.product.listingId, ...(item.fallback ? [item.fallback.listingId] : [])] : [],
  );
  const ids = listingIds.flatMap((id) => {
    const productId = findListingById(db, id)?.productId;
    return productId == null ? [] : [productId];
  });
  return [...new Set(ids)];
}
