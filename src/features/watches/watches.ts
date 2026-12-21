/**
 * Watches (GLOSSARY: Watch): every Product of every Item on the List, chosen and fallback, Picked
 * or not, is watched, so an Offer on it triggers an alert. Nothing is stored: the Watches are read
 * from the List each time, so taking an Item off the List stops its alerts. A Store brand Listing
 * has no Product, so it is watched as itself.
 */
import type { Database } from '../../db/database.ts';
import { findListingById, type Listing } from '../catalogue/listings.ts';
import { effectiveProductId } from '../catalogue/effective-products.ts';
import { productListings } from '../catalogue/products.ts';
import { listItems } from '../list/running-list.ts';
import { type Offer, runningOffersByListing } from '../offers/offers.ts';

export interface WatchedProduct {
  /** A Listing of the Product: the first Item's chosen or fallback one. */
  listingId: number;
  /** null for a Store brand Listing. */
  productId: number | null;
  name: string;
  sizeText: string;
  /** The Items on the List that have this Product as chosen or fallback Product. */
  itemIds: number[];
  /** Offers running today on any of the Product's Listings sold now. */
  offers: WatchedOffer[];
}

/** An Offer with the Listing it is on: `priceCents` is that Listing's shelf price. */
export type WatchedOffer = Offer & Pick<Listing, 'store' | 'name' | 'priceCents' | 'url'>;

/** Every watched Product of a Household, by name: those of the Items on its List. */
export function watchedProducts(db: Database, household: number, now: Date): WatchedProduct[] {
  const watched = new Map<string, { listing: Listing; itemIds: number[] }>();
  for (const item of listItems(db, household)) {
    const refs = item.kind === 'store_brand' ? [item.listing] : [item.product, ...(item.fallback ? [item.fallback] : [])];
    for (const { listingId } of refs) {
      const listing = existingListing(db, listingId);
      const key = productKey(listing, effectiveProductId(db, household, listing.id));
      const entry = watched.get(key) ?? { listing, itemIds: [] };
      if (!entry.itemIds.includes(item.id)) entry.itemIds.push(item.id);
      watched.set(key, entry);
    }
  }

  const offers = runningOffersByListing(db, now);
  return [...watched.values()]
    .map(({ listing, itemIds }): WatchedProduct => ({
      listingId: listing.id,
      productId: effectiveProductId(db, household, listing.id),
      name: listing.name,
      sizeText: listing.sizeText,
      itemIds,
      offers: productListings(db, household, listing.id).flatMap(({ id, store, name, priceCents, url }) =>
        (offers.get(id) ?? []).map((offer) => ({ ...offer, store, name, priceCents, url })),
      ),
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.listingId - b.listingId);
}

/**
 * The watched Products on Offer today: the alert evaluation. The in-app banner counts the Items
 * they belong to and the daily Offer fetch sends them as a push. It only reads, so it can be run
 * any number of times.
 */
export function watchedProductsOnOffer(db: Database, household: number, now: Date): WatchedProduct[] {
  return watchedProducts(db, household, now).filter((product) => product.offers.length > 0);
}

/** What a Watch is on: the Listing's Product, or a Store brand Listing itself. */
function productKey(listing: Listing, productId: number | null): string {
  return productId === null ? `listing:${listing.id}` : `product:${productId}`;
}

function existingListing(db: Database, listingId: number): Listing {
  const listing = findListingById(db, listingId);
  if (!listing) throw new Error(`An Item refers to missing Listing ${listingId}`);
  return listing;
}
