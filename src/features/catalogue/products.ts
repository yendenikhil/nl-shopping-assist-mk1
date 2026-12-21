/**
 * Products (GLOSSARY): one exact variant of a good, sold by several Stores as Listings. Matching
 * (#14) links Listings across Stores through `listings.product_id`. An Item stores the Listing it
 * was picked as; its Product is that Listing's `productId`.
 */
import type { Database } from '../../db/database.ts';
import { STORE_CODES, type StoreCode } from '../../stores.ts';
import {
  findListingById,
  findListingsOfProducts,
  isStoreListing,
  type Listing,
  soldWithoutPriceSince,
  wasDroppedByImport,
} from './listings.ts';
import { lastSuccessfulRefresh, type SuccessfulRefresh } from './refresh-log.ts';

/**
 * The Listings of the Product that `listingId` belongs to, one per Store that sells it now
 * (`isSoldNow`). A Store brand Listing has no Product (ADR-0002), so it stands alone.
 */
export function productListings(db: Database, listingId: number, stores: readonly StoreCode[] = STORE_CODES): Listing[] {
  const listing = findListingById(db, listingId);
  if (!listing) return [];
  if (listing.productId === null) return [listing].filter((l) => stores.includes(l.store.code) && isSoldNow(db, l));
  return soldListingsOf(db, [listing.productId], stores);
}

/**
 * Whether the Store still sells this Listing: its Store's last successful Catalogue refresh
 * included it, with a price or without one. A Connector (the daily Offer fetch, a Price check or the live Jumbo search) that
 * sees a Listing later only moves `updatedAt` forward, so this stays true for it. A Store never
 * refreshed has not said what it sells: all its Listings count, but for those the last import of
 * Checkjebon's dataset had already left out (#75). Retired Listings and Lidl's never count
 * (`isStoreListing`).
 */
export function isSoldNow(db: Database, listing: Listing): boolean {
  return soldNowCheck(db)(listing);
}

/** `isSoldNow` for a caller asking about many Listings: each Store's last refresh is read once. */
export function soldNowCheck(db: Database): (listing: Listing) => boolean {
  const refreshes = new Map<StoreCode, SuccessfulRefresh | undefined>();
  return (listing) => {
    if (!isStoreListing(listing)) return false;
    const store = listing.store.code;
    if (!refreshes.has(store)) refreshes.set(store, lastSuccessfulRefresh(db, store));
    const refresh = refreshes.get(store);
    if (!refresh) return !wasDroppedByImport(db, listing.id);
    return listing.updatedAt >= refresh.at || soldWithoutPriceSince(db, listing.id, refresh.at);
  };
}

/** The Listings of this Product at every Store that sells it now. */
export function listingsOfProduct(db: Database, productId: number, stores: readonly StoreCode[] = STORE_CODES): Listing[] {
  return soldListingsOf(db, [productId], stores);
}

/**
 * Listings, sold now, of the other Products that are the same good as this one in another Pack
 * size: Products sharing its `good_key` (brand, name words and attributes, without the Pack size).
 * Upsize suggestions (#20) look for a larger Pack size among them.
 */
export function otherPackSizeListings(db: Database, productId: number, stores: readonly StoreCode[] = STORE_CODES): Listing[] {
  const others = db
    .prepare(
      `SELECT other.id FROM products p JOIN products other ON other.good_key = p.good_key AND other.id != p.id
       WHERE p.id = ? ORDER BY other.id`,
    )
    .all(productId) as Array<{ id: number }>;
  return soldListingsOf(db, others.map((p) => p.id), stores);
}

/** The Listings of these Products that the Stores sell now. */
function soldListingsOf(db: Database, productIds: readonly number[], stores: readonly StoreCode[]): Listing[] {
  return findListingsOfProducts(db, productIds, stores).filter(soldNowCheck(db));
}
