/**
 * The Match review queue (#15, ADR-0002). Matching queues a 'pending' Match when its best
 * candidate scored at least REVIEW_THRESHOLD but could not be linked automatically. A pending Match
 * is shared by the Installation (ADR-0011), but each Household answers it for itself: confirming or
 * rejecting is remembered as the Household's pairs, and the Match stays pending for the others.
 */
import { type Database, transaction } from '../../db/database.ts';
import { effectiveListingIds, effectiveListings, effectiveProductId, hasAnswered } from '../catalogue/effective-products.ts';
import { findListingById, findListingsOfProducts, type Listing, RETIRED_ID_PREFIX } from '../catalogue/listings.ts';
import { listItems } from '../list/running-list.ts';
import { listingIdsTickedOnOpenTrip } from '../trips/open-trip.ts';
import { listPurchases } from '../trips/purchases.ts';
import type { MatchDifference } from './matcher.ts';
import { recordDecision, recordPairs } from './household-pairs.ts';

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
 * A pending Match is still a question for a Household only while the candidate Product has no
 * Listing at the Listing's Store (a Product has at most one Listing per Store), the Listing is not
 * already on it, and the Household has not decided anything about the pair.
 */
function stillOpen(household: number): string {
  const id = Number(household);
  return `m.status = 'pending'
  AND l.product_id IS NOT m.product_id
  AND NOT EXISTS (SELECT 1 FROM listings o WHERE o.product_id = m.product_id AND o.store = l.store
    AND o.store_listing_id NOT LIKE '${RETIRED_ID_PREFIX}%')
  AND NOT EXISTS (SELECT 1 FROM household_pairs hp JOIN listings o ON o.product_id = m.product_id
    WHERE hp.household_id = ${id}
      AND ((hp.store_a = l.store AND hp.id_a = l.store_listing_id AND hp.store_b = o.store AND hp.id_b = o.store_listing_id)
        OR (hp.store_b = l.store AND hp.id_b = l.store_listing_id AND hp.store_a = o.store AND hp.id_a = o.store_listing_id)))`;
}

/**
 * One page of the queue, most useful first: Matches touching a Product on the List, then the
 * highest score.
 */
export function reviewQueue(db: Database, household: number, limit: number, offset: number, scope: ReviewScope = 'all'): ReviewQueuePage {
  const STILL_OPEN = stillOpen(household);
  const onList = productIdsOnList(db, household);
  const placeholders = onList.map(() => '?').join(', ') || 'NULL';
  const onListSql = `(l.product_id IN (${placeholders}) OR m.product_id IN (${placeholders}))`;
  const scoped = scope === 'all' ? [] : scope === 'list' ? onList : productIdsInUse(db, household);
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
export function pendingMatchesFor(db: Database, household: number, listingIds: readonly number[], limit = 10): PendingMatch[] {
  if (listingIds.length === 0) return [];
  const STILL_OPEN = stillOpen(household);
  const ids = listingIds.map(() => '?').join(', ');
  const onList = productIdsOnList(db, household);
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
 * Listing's Product joins this Listing's Product with all its Listings, for this Household only: it
 * is recorded as the Household's pairs (ADR-0011), so later refreshes keep it. A Product has at most one Listing per Store, so two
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
    const kept = effectiveListings(db, household, listing.id);
    if (!effectiveListingIds(db, household, listing.id).includes(other.id)) {
      const moving = effectiveListings(db, household, other.id);
      const clash = moving.find((m) => kept.some((k) => k.store.code === m.store.code));
      if (clash) throw new CannotLinkError(`Both already have a Listing at ${clash.store.name}`);
      recordDecision(db, now, `linked ${listing.name} with ${moving.map((m) => m.name).join(', ')}`, recordPairs(db, household, 'same', kept, moving), 'linked');
    }
    const listings = effectiveListings(db, household, listing.id);
    return { productId: effectiveProductId(db, household, listing.id) as number, listings };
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
 * The Listing joins the candidate Product, for this Household. 409 (MatchNotPendingError) when the
 * Household already decided the pair, or when the candidate Product meanwhile has a Listing at the
 * Listing's Store.
 */
export function confirmMatch(db: Database, household: number, matchId: number, now: Date): DecidedMatch {
  return transaction(db, () => {
    const match = pendingMatch(db, household, matchId);
    const listing = findListingById(db, match.listing_id) as Listing;
    const candidate = candidateListings(db, household, match.product_id);
    const taken = candidate.some((l) => l.store.code === listing.store.code);
    if (taken) throw new MatchNotPendingError(`That Product already has a Listing at ${listing.store.name}`);

    recordDecision(db, now, `confirmed that ${listing.name} is the same as ${candidate[0]?.name ?? 'the candidate'}`, recordPairs(db, household, 'same', [listing], candidate), 'confirmed');
    return decide(match, 'confirmed', now);
  });
}

/** Remembers that the Listing is not the candidate Product: this Household is never asked about the pair again. */
export function rejectMatch(db: Database, household: number, matchId: number, now: Date): DecidedMatch {
  return transaction(db, () => {
    const match = pendingMatch(db, household, matchId);
    const listing = findListingById(db, match.listing_id) as Listing;
    const candidate = candidateListings(db, household, match.product_id);
    recordDecision(db, now, `rejected that ${listing.name} is the same as ${candidate[0]?.name ?? 'the candidate'}`, recordPairs(db, household, 'not_same', [listing], candidate), 'rejected');
    return decide(match, 'rejected', now);
  });
}

/** The candidate Product's Listings as the Household sees them. */
function candidateListings(db: Database, household: number, productId: number): Listing[] {
  const seen = new Map<number, Listing>();
  for (const own of findListingsOfProducts(db, [productId])) {
    for (const listing of effectiveListings(db, household, own.id)) seen.set(listing.id, listing);
  }
  return [...seen.values()];
}

function pendingMatch(db: Database, household: number, matchId: number): { id: number; listing_id: number; product_id: number } {
  const row = db.prepare('SELECT id, listing_id, product_id, status FROM matches WHERE id = ?').get(matchId) as
    | { id: number; listing_id: number; product_id: number; status: string }
    | undefined;
  if (!row) throw new UnknownMatchError(`No Match ${matchId}`);
  if (row.status !== 'pending') throw new MatchNotPendingError(`Match ${matchId} is already ${row.status}`);
  if (hasAnswered(db, household, row.listing_id, row.product_id)) {
    throw new MatchNotPendingError(`Match ${matchId} is already decided`);
  }
  return row;
}

function decide(match: { id: number; listing_id: number; product_id: number }, status: DecidedMatch['status'], now: Date): DecidedMatch {
  return { id: match.id, status, listingId: match.listing_id, productId: match.product_id, decidedAt: now.toISOString() };
}

interface MatchRow {
  id: number;
  listing_id: number;
  product_id: number;
  score: number;
  differences: string;
  on_list: number;
}

/** The shared Products the Household uses: on the List, or bought (a purchase of a closed Trip, or ticked on the open Trip). */
function productIdsInUse(db: Database, household: number): number[] {
  const boughtListingIds = new Set([...listPurchases(db, household).map((p) => p.listingId), ...listingIdsTickedOnOpenTrip(db, household)]);
  const bought = [...boughtListingIds].flatMap((listingId) => {
    const productId = findListingById(db, listingId)?.productId;
    return productId === null || productId === undefined ? [] : [productId];
  });
  return [...new Set([...productIdsOnList(db, household), ...bought])];
}

/** Shared Products of the Household's Items on the List, chosen and fallback. */
export function productIdsOnList(db: Database, household: number): number[] {
  const listingIds = listItems(db, household).flatMap((item) =>
    item.kind === 'product' ? [item.product.listingId, ...(item.fallback ? [item.fallback.listingId] : [])] : [],
  );
  const ids = listingIds.flatMap((id) => {
    const productId = findListingById(db, id)?.productId;
    return productId == null ? [] : [productId];
  });
  return [...new Set(ids)];
}
