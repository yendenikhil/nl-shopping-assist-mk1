/**
 * Products (GLOSSARY): one exact variant of a good, sold by several Stores as Listings. Matching
 * (#14) links Listings across Stores through `listings.product_id`. An Item stores the Listing it
 * was picked as; its Product is that Listing's `productId`.
 */
import type { Database } from '../../db/database.ts';
import { isStoreCode } from '../../stores.ts';
import { latestBaselineImportAt } from './baseline-import.ts';
import {
  findHandEnteredListingsOfProducts,
  findListingById,
  findListingsOfProducts,
  type Listing,
} from './listings.ts';

/**
 * The Listings of the Product that `listingId` belongs to, one per Store that sells it now. A
 * Listing the latest Baseline catalogue import left out is no longer sold, so it is not included.
 * A Store brand Listing has no Product (ADR-0002), so it stands alone.
 */
export function productListings(db: Database, listingId: number): Listing[] {
  const listing = findListingById(db, listingId);
  if (!listing) return [];
  if (listing.productId === null) return [listing].filter((l) => isSoldNow(db, l));
  return soldListingsOf(db, [listing.productId]);
}

/**
 * Whether the Store still sells this Listing: the latest Baseline catalogue import included it.
 * A Connector (the daily Offer fetch or a Price check) that sees a Listing later only moves `updatedAt` forward, so this
 * stays true for it. A hand-entered price counts as sold until the shopper replaces it.
 */
export function isSoldNow(db: Database, listing: Listing): boolean {
  // Lidl left the app: a Listing kept for a past Trip or a List Item is never sold.
  if (!isStoreCode(listing.store.code)) return false;
  // A hand-entered price is never in an import; it goes stale instead (#21).
  if (listing.handEntered) return true;
  const latestImport = latestBaselineImportAt(db);
  return latestImport === undefined || listing.updatedAt >= latestImport;
}

/** The Listings of this Product at every Store that sells it now. */
export function listingsOfProduct(db: Database, productId: number): Listing[] {
  return soldListingsOf(db, [productId]);
}

/**
 * Listings, sold now, of the other Products that are the same good as this one in another Pack
 * size: Products sharing its `good_key` (brand, name words and attributes, without the Pack size).
 * Upsize suggestions (#20) look for a larger Pack size among them.
 */
export function otherPackSizeListings(db: Database, productId: number): Listing[] {
  const others = db
    .prepare(
      `SELECT other.id FROM products p JOIN products other ON other.good_key = p.good_key AND other.id != p.id
       WHERE p.id = ? ORDER BY other.id`,
    )
    .all(productId) as Array<{ id: number }>;
  return soldListingsOf(db, others.map((p) => p.id));
}

/**
 * The Listings of these Products that the Stores sell now, one per Product and Store (#33). A Store's
 * real Listing carries the hand-entered price entered for the Product there, if any, next to its own
 * fetched price. Where the Store has no real Listing (yet), the placeholder Listing stands in.
 */
function soldListingsOf(db: Database, productIds: readonly number[]): Listing[] {
  const real = findListingsOfProducts(db, productIds).filter((l) => isSoldNow(db, l));
  const placeholders = findHandEnteredListingsOfProducts(db, productIds);
  const placeholderOf = (l: Listing) => placeholders.find((p) => p.productId === l.productId && p.store.code === l.store.code);
  const withHandPrices = real.map((l) => {
    const placeholder = placeholderOf(l);
    return placeholder ? { ...l, prices: { ...l.prices, handEntered: placeholder.prices.handEntered } } : l;
  });
  const alone = placeholders.filter((p) => !real.some((l) => l.productId === p.productId && l.store.code === p.store.code));
  return [...withHandPrices, ...alone];
}

/** The Listing with the hand-entered price waiting for its Product at its Store, if any (a frozen Trip shows both). */
export function withHandPrice(db: Database, listing: Listing): Listing {
  if (listing.handEntered || listing.productId === null) return listing;
  const placeholder = findHandEnteredListingsOfProducts(db, [listing.productId]).find((p) => p.store.code === listing.store.code);
  return placeholder ? { ...listing, prices: { ...listing.prices, handEntered: placeholder.prices.handEntered } } : listing;
}
