/**
 * Autocomplete for adding Items (spec stories 3-5). Fuzzy text only, no LLM (ADR-0004).
 * It offers candidate Products, one per Product however many Stores sell it, each with its
 * Listings (so the shopper sees every Store's price). Products added before (still on the List,
 * removed or bought) rank above every other result; within each group the catalogue search order
 * holds. An unbranded query like "melk bio" yields the top few candidate Products across brands,
 * and the shopper picks one exact variant to add.
 *
 * A candidate is not a Suggestion (GLOSSARY): Upsize and Multi-buy suggestions belong to
 * Validation (src/features/trips/suggestions.ts).
 */
import type { Database } from '../../db/database.ts';
import type { StoreCode } from '../../stores.ts';
import { findListingById, findListingsOfProducts, type Listing, listingIdsOfProduct } from '../catalogue/listings.ts';
import { isStoreBrand } from '../catalogue/store-brand.ts';
import { searchListings } from '../catalogue/search.ts';
import { groupByProduct } from '../matching/products.ts';
import { everAddedListingIds, findItemOnList, InvalidItemError } from './running-list.ts';

/** How many candidate Products autocomplete offers: a phone screen's worth. */
export const CANDIDATE_LIMIT = 8;

/**
 * A candidate Product. It carries its cheapest Listing's fields (`id` is what adding it puts on
 * the List), plus all the Product's Listings, cheapest first.
 */
export interface Candidate extends Listing {
  /** True when this Product was on the List before (now or in the past), through any of its Listings. */
  previouslyAdded: boolean;
  listings: Listing[];
}

export function autocomplete(db: Database, query: string, limit = CANDIDATE_LIMIT): Candidate[] {
  const matches = searchListings(db, query, Number.POSITIVE_INFINITY);
  if (matches.length === 0) return [];

  const added = everAddedListingIds(db);
  const candidates = groupByProduct(db, matches).map((group): Candidate => ({
    ...group.listings[0]!,
    // Added as a Listing no search shows (one kept from Lidl) counts too.
    previouslyAdded: [
      ...group.listings.map((listing) => listing.id),
      ...(group.productId === null ? [] : listingIdsOfProduct(db, group.productId)),
    ].some((id) => added.has(id)),
    listings: group.listings,
  }));
  return [...candidates.filter((c) => c.previouslyAdded), ...candidates.filter((c) => !c.previouslyAdded)].slice(0, limit);
}

/**
 * The picker behind "+ same item at another Store" (#61): Listings the Item's Product could be
 * linked to. Only Listings of a Product that sells at none of the Stores the Item's Product already
 * sells at (so not linked yet, not its own Store, and linking cannot clash), never a Store brand
 * item or a hand-entered price. Search order, at most CANDIDATE_LIMIT.
 */
export function sameItemCandidates(db: Database, itemId: number, query: string, limit = CANDIDATE_LIMIT): Listing[] {
  const item = findItemOnList(db, itemId);
  if (item.kind !== 'product') throw new InvalidItemError('A Store brand item is never matched to another Store');
  const own = findListingById(db, item.product.listingId);
  if (!own || own.productId === null) return [];
  const ownStores = new Set(findListingsOfProducts(db, [own.productId]).map((l) => l.store.code));

  const usable = searchListings(db, query, Number.POSITIVE_INFINITY).filter(
    (l) => l.productId !== null && l.productId !== own.productId && !l.handEntered && !isStoreBrand(l.store.code, l.name),
  );
  const storesOf = new Map<number, StoreCode[]>();
  for (const l of findListingsOfProducts(db, [...new Set(usable.map((l) => l.productId as number))])) {
    storesOf.set(l.productId as number, [...(storesOf.get(l.productId as number) ?? []), l.store.code]);
  }
  return usable.filter((l) => !(storesOf.get(l.productId as number) ?? []).some((s) => ownStores.has(s))).slice(0, limit);
}
