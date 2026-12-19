/**
 * Products (GLOSSARY): one exact variant of a good, sold by several Stores as Listings. Matching
 * (#14) links Listings across Stores through `listings.product_id`. An Item stores the Listing it
 * was picked as; its Product is that Listing's `productId`.
 */
import type { Database } from '../../db/database.ts';
import { isStoreCode } from '../../stores.ts';
import { latestBaselineImportAt } from './baseline-import.ts';
import { findListingById, findListingsOfProducts, type Listing } from './listings.ts';
import { lastSuccessfulRefresh } from './refresh-log.ts';

/**
 * The Listings of the Product that `listingId` belongs to, one per Store that sells it now
 * (`isSoldNow`). A Store brand Listing has no Product (ADR-0002), so it stands alone.
 */
export function productListings(db: Database, listingId: number): Listing[] {
  const listing = findListingById(db, listingId);
  if (!listing) return [];
  if (listing.productId === null) return [listing].filter((l) => isSoldNow(db, l));
  return soldListingsOf(db, [listing.productId]);
}

/**
 * Whether the Store still sells this Listing: its Store's last successful Catalogue refresh
 * included it, or for a Store never refreshed, the latest Baseline catalogue import did. A
 * Connector (the daily Offer fetch or a Price check) that sees a Listing later only moves
 * `updatedAt` forward, so this stays true for it.
 */
export function isSoldNow(db: Database, listing: Listing): boolean {
  // Lidl left the app: a Listing kept for a past Trip or a List Item is never sold.
  if (!isStoreCode(listing.store.code)) return false;
  const since = lastSuccessfulRefresh(db, listing.store.code)?.at ?? latestBaselineImportAt(db);
  return since === undefined || listing.updatedAt >= since;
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

/** The Listings of these Products that the Stores sell now. */
function soldListingsOf(db: Database, productIds: readonly number[]): Listing[] {
  return findListingsOfProducts(db, productIds).filter((l) => isSoldNow(db, l));
}
