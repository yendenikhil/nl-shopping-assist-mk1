/**
 * What a Household sees as a Product (ADR-0011): the shared automatic Matches (`listings.product_id`),
 * overridden by the Household's own pairs of Store product ids (`household_pairs`). A "same" pair
 * joins two Listings, a "not same" pair cuts the automatic link between them. A Product is then
 * the Listings connected to each other, so what one Household decides never reaches another.
 */
import type { Database } from '../../db/database.ts';
import { AT_A_STORE, type Listing, LISTING_COLUMNS, type ListingRow, RETIRED_ID_PREFIX, toListing } from './listings.ts';

type Pair = { store: string; id: string };


/**
 * The ids of every Listing in the Household's Product of this Listing, itself included, retired
 * ones too (an Item may still hold a Listing kept from Lidl). A Listing without a Product (a Store
 * brand item) stands alone.
 */
export function effectiveListingIds(db: Database, household: number, listingId: number): number[] {
  const start = db.prepare('SELECT id, store, store_listing_id, product_id FROM listings WHERE id = ?').get(listingId) as unknown as
    | ListingKey
    | undefined;
  if (!start) return [];
  const notSame = (a: ListingKey, b: ListingKey) => pairVerdict(db, household, a, b) === 0;
  const seen = new Map<number, ListingKey>([[start.id, start]]);
  const queue = [start];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const neighbours: ListingKey[] = [];
    if (current.product_id !== null) {
      const mates = db
        .prepare('SELECT id, store, store_listing_id, product_id FROM listings WHERE product_id = ? AND id <> ?')
        .all(current.product_id, current.id) as unknown as ListingKey[];
      neighbours.push(...mates.filter((mate) => !notSame(current, mate)));
    }
    for (const other of samePairsOf(db, household, current)) neighbours.push(other);
    for (const next of neighbours) {
      if (seen.has(next.id)) continue;
      seen.set(next.id, next);
      queue.push(next);
    }
  }
  return [...seen.keys()].sort((a, b) => a - b);
}

/** The Household's Product of this Listing: its Listings at today's Stores, cheapest first. */
export function effectiveListings(db: Database, household: number, listingId: number): Listing[] {
  const ids = effectiveListingIds(db, household, listingId);
  if (ids.length === 0) return [];
  const rows = db
    .prepare(
      `SELECT ${LISTING_COLUMNS} FROM listings l JOIN stores s ON s.code = l.store
       WHERE l.id IN (${ids.map(() => '?').join(', ')}) AND ${AT_A_STORE}
         AND l.store_listing_id NOT LIKE '${RETIRED_ID_PREFIX}%' ORDER BY l.price_cents, l.id`,
    )
    .all(...ids) as unknown as ListingRow[];
  return rows.map(toListing);
}

/**
 * A name for the Household's Product of this Listing: the lowest shared Product id among its
 * Listings, so that for a Product nobody changed it is the shared Product's id. Null for a Store
 * brand item.
 */
export function effectiveProductId(db: Database, household: number, listingId: number): number | null {
  const ids = effectiveListingIds(db, household, listingId);
  if (ids.length === 0) return null;
  const row = db
    .prepare(`SELECT MIN(product_id) AS id FROM listings WHERE id IN (${ids.map(() => '?').join(', ')})`)
    .get(...ids) as { id: number | null };
  return row.id;
}

/** Whether the Household has decided anything about this Listing and any Listing of the shared Product. */
export function hasAnswered(db: Database, household: number, listingId: number, productId: number): boolean {
  return (
    db
      .prepare(
        `SELECT 1 FROM household_pairs hp, listings l, listings o
         WHERE hp.household_id = ? AND l.id = ? AND o.product_id = ?
           AND ((hp.store_a = l.store AND hp.id_a = l.store_listing_id AND hp.store_b = o.store AND hp.id_b = o.store_listing_id)
             OR (hp.store_b = l.store AND hp.id_b = l.store_listing_id AND hp.store_a = o.store AND hp.id_a = o.store_listing_id))
         LIMIT 1`,
      )
      .get(household, listingId, productId) !== undefined
  );
}

interface ListingKey {
  id: number;
  store: string;
  store_listing_id: string;
  product_id: number | null;
}

function ordered(a: Pair, b: Pair): [Pair, Pair] {
  return a.store < b.store || (a.store === b.store && a.id < b.id) ? [a, b] : [b, a];
}

/** 1 same, 0 not same, undefined nothing decided. */
function pairVerdict(db: Database, household: number, x: ListingKey, y: ListingKey): number | undefined {
  const [a, b] = ordered({ store: x.store, id: x.store_listing_id }, { store: y.store, id: y.store_listing_id });
  const row = db
    .prepare('SELECT same FROM household_pairs WHERE household_id = ? AND store_a = ? AND id_a = ? AND store_b = ? AND id_b = ?')
    .get(household, a.store, a.id, b.store, b.id) as { same: number } | undefined;
  return row?.same;
}

/** The Listings the Household said are the same as this one. */
function samePairsOf(db: Database, household: number, listing: ListingKey): ListingKey[] {
  const rows = db
    .prepare(
      `SELECT o.id, o.store, o.store_listing_id, o.product_id
       FROM household_pairs hp
       JOIN listings o ON (hp.store_a = ? AND hp.id_a = ? AND o.store = hp.store_b AND o.store_listing_id = hp.id_b)
                       OR (hp.store_b = ? AND hp.id_b = ? AND o.store = hp.store_a AND o.store_listing_id = hp.id_a)
       WHERE hp.household_id = ? AND hp.same = 1`,
    )
    .all(listing.store, listing.store_listing_id, listing.store, listing.store_listing_id, household) as unknown as ListingKey[];
  return rows;
}

