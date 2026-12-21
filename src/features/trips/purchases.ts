/**
 * The purchase record: what the household bought, and when. A purchase is an Item ticked off a
 * Store list of a closed Trip, at the Store, Listing and price frozen when the Trip was confirmed.
 * Read purchases through `listPurchases`, not with raw SQL against trip_items.
 */
import type { Database } from '../../db/database.ts';
import { findListingById, type Listing } from '../catalogue/listings.ts';

export interface Purchase {
  tripId: number;
  itemId: number;
  /** The Listing bought: which Product (chosen or fallback), at which Store. */
  listingId: number;
  name: string;
  store: Listing['store'];
  /** Whether the Item's chosen Product or its fallback was bought. */
  product: 'chosen' | 'fallback';
  quantity: number;
  /** Shelf price and Effective price as frozen when the Trip was confirmed. */
  priceCents: number;
  effectivePriceCents: number;
  /** When it was ticked off in the shop (ISO 8601): the moment it was bought. */
  tickedAt: string;
  /** When its Trip was closed (ISO 8601). */
  closedAt: string;
}

export interface PurchaseQuery {
  /** Only purchases ticked at or after this time (ISO 8601, as `clock.now().toISOString()` gives). */
  since?: string;
}

interface PurchaseRow {
  trip_id: number;
  item_id: number;
  listing_id: number;
  product: Purchase['product'];
  quantity: number;
  price_cents: number;
  effective_price_cents: number;
  ticked_at: string;
  closed_at: string;
}

/** The Household's purchases, newest first. */
export function listPurchases(db: Database, household: number, query: PurchaseQuery = {}): Purchase[] {
  const rows = db
    .prepare(
      `SELECT ti.trip_id, ti.item_id, ti.listing_id, ti.product, ti.quantity, ti.price_cents,
              ti.effective_price_cents, ti.ticked_at, t.closed_at
       FROM trip_items ti JOIN trips t ON t.id = ti.trip_id
       WHERE t.household_id = ? AND t.status = 'closed' AND ti.ticked_at IS NOT NULL AND ti.ticked_at >= ?
       ORDER BY ti.ticked_at DESC, ti.id DESC`,
    )
    .all(household, query.since ?? '') as unknown as PurchaseRow[];
  return rows.map((row) => {
    const listing = findListingById(db, row.listing_id);
    if (!listing) throw new Error(`A purchase refers to missing Listing ${row.listing_id}`);
    return {
      tripId: row.trip_id,
      itemId: row.item_id,
      listingId: row.listing_id,
      name: listing.name,
      store: listing.store,
      product: row.product,
      quantity: row.quantity,
      priceCents: row.price_cents,
      effectivePriceCents: row.effective_price_cents,
      tickedAt: row.ticked_at,
      closedAt: row.closed_at,
    };
  });
}
