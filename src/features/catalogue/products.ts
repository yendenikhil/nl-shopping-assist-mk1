/**
 * Products (GLOSSARY): one exact variant of a good, sold by several Stores as Listings. Until
 * Matching (#14) links Listings across Stores, the Listing an Item was picked as stands in for
 * its Product, so a Product has exactly one Listing. #14 replaces the body of `productListings`
 * with the Product's matched Listings; its callers stay the same.
 */
import type { Database } from '../../db/database.ts';
import { latestBaselineImportAt } from './baseline-import.ts';
import { findListingById, type Listing } from './listings.ts';

/**
 * The Listings of the Product that `listingId` stands for, one per Store that sells it now. A
 * Listing the latest Baseline catalogue import left out is no longer sold, so it is not included.
 */
export function productListings(db: Database, listingId: number): Listing[] {
  const listing = findListingById(db, listingId);
  return listing && isSoldNow(db, listing) ? [listing] : [];
}

/**
 * Whether the Store still sells this Listing: the latest Baseline catalogue import included it.
 * A Connector or live refresh that sees a Listing later only moves `updatedAt` forward, so this
 * stays true for it.
 */
export function isSoldNow(db: Database, listing: Listing): boolean {
  const latestImport = latestBaselineImportAt(db);
  return latestImport === undefined || listing.updatedAt >= latestImport;
}
