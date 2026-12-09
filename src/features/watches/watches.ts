/**
 * Watches (GLOSSARY: Watch): which Products should trigger Offer alerts. A Watch belongs to a
 * Product, not to an Item row, so it survives the Item being bought or taken off the List. A
 * Store brand Listing has no Product, so its Watch is on the Listing itself.
 */
import type { Clock } from '../../clock.ts';
import { type Database, transaction } from '../../db/database.ts';
import { findListingById, findListingsOfProducts, type Listing } from '../catalogue/listings.ts';
import { productListings } from '../catalogue/products.ts';
import { listItems } from '../list/running-list.ts';
import { type Offer, runningOffersByListing } from '../offers/offers.ts';
import { listPurchases } from '../trips/purchases.ts';

export const AUTOMATIC_WATCH_PURCHASES = 2;
const AUTOMATIC_WATCH_WINDOW_MS = 8 * 7 * 24 * 60 * 60 * 1000;

/** Set by hand, or implied by buying the Product regularly. */
export type WatchSource = 'manual' | 'automatic';

export interface WatchedProduct {
  /** A Listing of the Product; `setWatch` takes it. */
  listingId: number;
  /** null for a Store brand Listing. */
  productId: number | null;
  name: string;
  sizeText: string;
  source: WatchSource;
  /** The Items on the List now for this Product. */
  itemIds: number[];
  /** Offers running today on any of the Product's Listings sold now. */
  offers: WatchedOffer[];
}

/** An Offer with the Listing it is on: `priceCents` is that Listing's shelf price. */
export type WatchedOffer = Offer & Pick<Listing, 'store' | 'name' | 'priceCents' | 'url'>;

export class UnknownListingError extends Error {}

/** Watches (or stops watching) the Product of this Listing, by hand. */
export function setWatch(db: Database, clock: Clock, listingId: number, watched: boolean): void {
  const listing = findListingById(db, listingId);
  if (!listing) throw new UnknownListingError(`No Product with listing id ${listingId}`);
  transaction(db, () => {
    // One decision per Product: it replaces any made through another of its Listings.
    const siblings = listing.productId === null ? [listing] : findListingsOfProducts(db, [listing.productId]);
    const forget = db.prepare('DELETE FROM watches WHERE listing_id = ?');
    for (const sibling of siblings) forget.run(sibling.id);
    db.prepare('INSERT INTO watches (listing_id, watched, decided_at) VALUES (?, ?, ?)').run(
      listingId,
      watched ? 1 : 0,
      clock.now().toISOString(),
    );
  });
}

/**
 * Every Watched Product, by name: those watched by hand, and those bought on at least
 * `AUTOMATIC_WATCH_PURCHASES` Trips in the last 8 weeks, unless the shopper turned the Watch off.
 * Automatic Watches are worked out from the purchase record each time, so they lapse by
 * themselves once the Product is no longer bought regularly.
 */
export function watchedProducts(db: Database, now: Date): WatchedProduct[] {
  const decisions = handDecisions(db);
  const watched = new Map<string, { listing: Listing; source: WatchSource }>();
  for (const [key, { listing, watched: on }] of decisions) {
    if (on) watched.set(key, { listing, source: 'manual' });
  }
  for (const [key, listing] of boughtRegularly(db, now)) {
    if (!decisions.has(key)) watched.set(key, { listing, source: 'automatic' });
  }

  const itemIds = itemIdsByProduct(db);
  const offers = runningOffersByListing(db, now);
  return [...watched]
    .map(([key, { listing, source }]): WatchedProduct => ({
      listingId: listing.id,
      productId: listing.productId,
      name: listing.name,
      sizeText: listing.sizeText,
      source,
      itemIds: itemIds.get(key) ?? [],
      offers: productListings(db, listing.id).flatMap(({ id, store, name, priceCents, url }) =>
        (offers.get(id) ?? []).map((offer) => ({ ...offer, store, name, priceCents, url })),
      ),
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.listingId - b.listingId);
}

/**
 * The Watched Products on Offer today: the alert evaluation. The in-app banner counts them and
 * the daily Offer fetch returns them (#31 sends them as a push). It only reads, so it can be run
 * any number of times.
 */
export function watchedProductsOnOffer(db: Database, now: Date): WatchedProduct[] {
  return watchedProducts(db, now).filter((product) => product.offers.length > 0);
}

/** What the shopper decided by hand, per Product. The latest decision wins. */
function handDecisions(db: Database): Map<string, { listing: Listing; watched: boolean }> {
  // Two Listings can each carry a decision once a confirmed Match puts them on one Product.
  const rows = db
    .prepare('SELECT listing_id, watched FROM watches ORDER BY decided_at, listing_id')
    .all() as unknown as Array<{ listing_id: number; watched: number }>;
  const decisions = new Map<string, { listing: Listing; watched: boolean }>();
  for (const row of rows) {
    const listing = existingListing(db, row.listing_id);
    decisions.set(productKey(listing), { listing, watched: row.watched === 1 });
  }
  return decisions;
}

/** Products bought regularly, each with the Listing bought most recently. */
function boughtRegularly(db: Database, now: Date): Map<string, Listing> {
  const since = new Date(now.getTime() - AUTOMATIC_WATCH_WINDOW_MS).toISOString();
  const bought = new Map<string, { listing: Listing; tripIds: Set<number> }>();
  // Newest first, so the first Listing seen for a Product is the latest one bought.
  for (const purchase of listPurchases(db, { since })) {
    const listing = existingListing(db, purchase.listingId);
    const key = productKey(listing);
    const entry = bought.get(key) ?? { listing, tripIds: new Set<number>() };
    entry.tripIds.add(purchase.tripId);
    bought.set(key, entry);
  }
  return new Map(
    [...bought]
      .filter(([, { tripIds }]) => tripIds.size >= AUTOMATIC_WATCH_PURCHASES)
      .map(([key, { listing }]) => [key, listing]),
  );
}

/** What a Watch is on: the Listing's Product, or a Store brand Listing itself. */
function productKey(listing: Listing): string {
  return listing.productId === null ? `listing:${listing.id}` : `product:${listing.productId}`;
}

function itemIdsByProduct(db: Database): Map<string, number[]> {
  const byProduct = new Map<string, number[]>();
  for (const item of listItems(db)) {
    const chosen = item.kind === 'store_brand' ? item.listing : item.product;
    const key = productKey(existingListing(db, chosen.listingId));
    byProduct.set(key, [...(byProduct.get(key) ?? []), item.id]);
  }
  return byProduct;
}

function existingListing(db: Database, listingId: number): Listing {
  const listing = findListingById(db, listingId);
  if (!listing) throw new Error(`A Watch or Item refers to missing Listing ${listingId}`);
  return listing;
}
