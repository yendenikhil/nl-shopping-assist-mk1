/**
 * The Match review queue (#15, ADR-0002). Matching queues a 'pending' Match when its best
 * candidate scored at least REVIEW_THRESHOLD but could not be linked automatically. The user
 * confirms or rejects each pair once; both decisions are remembered, and Matching never proposes
 * a rejected pair again.
 */
import { type Database, transaction } from '../../db/database.ts';
import {
  findListingById,
  findListingsOfProducts,
  type Listing,
  RETIRED_ID_PREFIX,
  setListingProduct,
} from '../catalogue/listings.ts';
import { householdIds } from '../households/households.ts';
import { listItems } from '../list/running-list.ts';
import { listingIdsTickedOnOpenTrip } from '../trips/open-trip.ts';
import { listPurchases } from '../trips/purchases.ts';
import type { MatchDifference } from './matcher.ts';
import { recordPairs } from './household-pairs.ts';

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
    AND o.store_listing_id NOT LIKE '${RETIRED_ID_PREFIX}%')`;

/**
 * One page of the queue, most useful first: Matches touching a Product on the List, then the
 * highest score.
 */
export function reviewQueue(db: Database, limit: number, offset: number, scope: ReviewScope = 'all'): ReviewQueuePage {
  const onList = productIdsOnList(db);
  const placeholders = onList.map(() => '?').join(', ') || 'NULL';
  const onListSql = `(l.product_id IN (${placeholders}) OR m.product_id IN (${placeholders}))`;
  const scoped = scope === 'all' ? [] : scope === 'list' ? onList : productIdsInUse(db);
  const scopedIn = scoped.map(() => '?').join(', ') || 'NULL';
  const where = scope === 'all' ? STILL_OPEN : `${STILL_OPEN} AND (l.product_id IN (${scopedIn}) OR m.product_id IN (${scopedIn}))`;
  const whereParams = scope === 'all' ? [] : [...scoped, ...scoped];

  const total = Number(
    db.prepare(`SELECT COUNT(*) AS n FROM matches m JOIN listings l ON l.id = m.listing_id WHERE ${where}`).get(...whereParams)?.n,
  );
  const rows = db
    .prepare(
      `SELECT m.id, m.listing_id, m.product_id, m.score, m.differences, ${onListSql} AS on_list
       FROM matches m JOIN listings l ON l.id = m.listing_id
       WHERE ${where}
       ORDER BY on_list DESC, m.score DESC, m.id
       LIMIT ? OFFSET ?`,
    )
    .all(...onList, ...onList, ...whereParams, limit, offset) as unknown as MatchRow[];

  return { total, limit, offset, matches: toPendingMatches(db, rows) };
}

/**
 * The pending Matches of these Listings, e.g. the ones search shows (#43): the Listing is the one in
 * question, or its Product is the candidate. Highest score first, at most `limit`.
 */
export function pendingMatchesFor(db: Database, listingIds: readonly number[], limit = 10): PendingMatch[] {
  if (listingIds.length === 0) return [];
  const ids = listingIds.map(() => '?').join(', ');
  const onList = productIdsOnList(db);
  const onListIn = onList.map(() => '?').join(', ') || 'NULL';
  const rows = db
    .prepare(
      `SELECT m.id, m.listing_id, m.product_id, m.score, m.differences,
         (l.product_id IN (${onListIn}) OR m.product_id IN (${onListIn})) AS on_list
       FROM matches m JOIN listings l ON l.id = m.listing_id
       WHERE ${STILL_OPEN}
         AND (m.listing_id IN (${ids}) OR m.product_id IN (SELECT product_id FROM listings WHERE id IN (${ids})))
       ORDER BY m.score DESC, m.id LIMIT ?`,
    )
    .all(...onList, ...onList, ...listingIds, ...listingIds, limit) as unknown as MatchRow[];
  return toPendingMatches(db, rows);
}

function toPendingMatches(db: Database, rows: readonly MatchRow[]): PendingMatch[] {
  const candidates = findListingsOfProducts(db, [...new Set(rows.map((r) => r.product_id))]);
  return rows.map((row) => ({
      id: row.id,
      score: row.score,
      differences: JSON.parse(row.differences) as MatchDifference[],
      listing: findListingById(db, row.listing_id) as Listing,
      candidate: { productId: row.product_id, listings: candidates.filter((l) => l.productId === row.product_id) },
      onList: row.on_list === 1,
  }));
}

/**
 * The whole queue; only Matches touching a Product on the List; or touching a Product the shopper
 * uses ('mine', the Review page's): on the List or bought (#43).
 */
export type ReviewScope = 'all' | 'list' | 'mine';

/** The two Listings cannot be one Product: a Store brand item, or both Products sell at the same Store. */
export class CannotLinkError extends Error {}

export interface LinkedProduct {
  productId: number;
  /** The Product's Listings now, cheapest first. */
  listings: Listing[];
}

/**
 * "Same item" (#40): the shopper says two Listings are one Product, e.g. from search. The other
 * Listing's Product joins this Listing's Product with all its Listings, and the pair is recorded as
 * a confirmed Match, so later refreshes keep it. A Product has at most one Listing per Store, so two
 * Products that both sell at a Store cannot be linked (CannotLinkError).
 */
export function linkListings(db: Database, household: number, listingId: number, otherListingId: number, now: Date): LinkedProduct {
  return transaction(db, () => {
    const listing = findListingById(db, listingId);
    const other = findListingById(db, otherListingId);
    if (!listing || !other) throw new UnknownMatchError(`No Listing ${listing ? otherListingId : listingId}`);
    if (listing.productId === null || other.productId === null) {
      throw new CannotLinkError('A Store brand item is never matched to a Product');
    }
    const keep = listing.productId;
    const merge = other.productId;
    if (keep !== merge) {
      const kept = findListingsOfProducts(db, [keep]);
      const moving = findListingsOfProducts(db, [merge]);
      const clash = moving.find((m) => kept.some((k) => k.store.code === m.store.code));
      if (clash) throw new CannotLinkError(`Both already have a Listing at ${clash.store.name}`);

      recordPairs(db, household, 'same', kept, moving);
      db.prepare('UPDATE listings SET product_id = ? WHERE product_id = ?').run(keep, merge);
      db.prepare('DELETE FROM matches WHERE product_id = ?').run(merge);
      db.prepare('DELETE FROM products WHERE id = ?').run(merge);
      db.prepare(
        `INSERT INTO matches (listing_id, product_id, status, score, differences, created_at, decided_at)
         VALUES (?, ?, 'confirmed', 1, '[]', ?, ?) ON CONFLICT (listing_id, product_id) DO UPDATE SET
           status = 'confirmed', decided_at = excluded.decided_at`,
      ).run(other.id, keep, now.toISOString(), now.toISOString());
    }
    return { productId: keep, listings: findListingsOfProducts(db, [keep]) };
  });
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
export function confirmMatch(db: Database, household: number, matchId: number, now: Date): DecidedMatch {
  return transaction(db, () => {
    const match = pendingMatch(db, matchId);
    const listing = findListingById(db, match.listing_id) as Listing;
    const taken = findListingsOfProducts(db, [match.product_id]).some((l) => l.store.code === listing.store.code);
    if (taken) throw new MatchNotPendingError(`That Product already has a Listing at ${listing.store.name}`);

    recordPairs(db, household, 'same', [listing], findListingsOfProducts(db, [match.product_id]));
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
export function rejectMatch(db: Database, household: number, matchId: number, now: Date): DecidedMatch {
  return transaction(db, () => {
    const match = pendingMatch(db, matchId);
    recordPairs(db, household, 'not_same', [findListingById(db, match.listing_id) as Listing], findListingsOfProducts(db, [match.product_id]));
    return decide(db, match, 'rejected', now);
  });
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

/** The Products the shopper uses: on the List, or bought (a purchase of a closed Trip, or ticked on the open Trip). */
function productIdsInUse(db: Database): number[] {
  const boughtListingIds = new Set(
    householdIds(db).flatMap((household) => [
      ...listPurchases(db, household).map((p) => p.listingId),
      ...listingIdsTickedOnOpenTrip(db, household),
    ]),
  );
  const bought = [...boughtListingIds].flatMap((listingId) => {
    const productId = findListingById(db, listingId)?.productId;
    return productId === null || productId === undefined ? [] : [productId];
  });
  return [...new Set([...productIdsOnList(db), ...bought])];
}

/** Products of the Items on the List, chosen and fallback. */
export function productIdsOnList(db: Database): number[] {
  const listingIds = householdIds(db).flatMap((household) => listItems(db, household)).flatMap((item) =>
    item.kind === 'product' ? [item.product.listingId, ...(item.fallback ? [item.fallback.listingId] : [])] : [],
  );
  const ids = listingIds.flatMap((id) => {
    const productId = findListingById(db, id)?.productId;
    return productId == null ? [] : [productId];
  });
  return [...new Set(ids)];
}
