/**
 * Products (GLOSSARY): one exact variant of a good, sold by several Stores as Listings. Matching
 * (#14) links Listings across Stores through `listings.product_id`. An Item stores the Listing it
 * was picked as; its Product is that Listing's `productId`.
 */
import type { Database } from '../../db/database.ts';
import { latestBaselineImportAt } from './baseline-import.ts';
import { findListingById, findListingsOfProducts, type Listing } from './listings.ts';

/**
 * The Listings of the Product that `listingId` belongs to, one per Store that sells it now. A
 * Listing the latest Baseline catalogue import left out is no longer sold, so it is not included.
 * A Store brand Listing has no Product (ADR-0002), so it stands alone.
 */
export function productListings(db: Database, listingId: number): Listing[] {
  const listing = findListingById(db, listingId);
  if (!listing) return [];
  const listings = listing.productId === null ? [listing] : findListingsOfProducts(db, [listing.productId]);
  return listings.filter((l) => isSoldNow(db, l));
}

/**
 * Whether the Store still sells this Listing: the latest Baseline catalogue import included it.
 * A Connector or live refresh that sees a Listing later only moves `updatedAt` forward, so this
 * stays true for it. A hand-entered price counts as sold until the shopper replaces it.
 */
export function isSoldNow(db: Database, listing: Listing): boolean {
  // A hand-entered price is never in an import; it goes stale instead (#21).
  if (listing.handEntered) return true;
  const latestImport = latestBaselineImportAt(db);
  return latestImport === undefined || listing.updatedAt >= latestImport;
}

/** The Listings of this Product at every Store that sells it now. */
export function listingsOfProduct(db: Database, productId: number): Listing[] {
  return findListingsOfProducts(db, [productId]).filter((l) => isSoldNow(db, l));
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
  return findListingsOfProducts(db, others.map((p) => p.id)).filter((l) => isSoldNow(db, l));
}
