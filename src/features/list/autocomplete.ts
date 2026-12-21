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
import { effectiveListingIds, effectiveListings } from '../catalogue/effective-products.ts';
import { findListingById, type Listing } from '../catalogue/listings.ts';
import { isStoreBrand } from '../catalogue/store-brand.ts';
import { searchListings } from '../catalogue/search.ts';
import { storesInUse } from '../stores/chosen-stores.ts';
import { groupByProduct, type ProductGroup } from '../matching/products.ts';
import { everAddedListingIds, findItemOnList, InvalidItemError } from './running-list.ts';

/** How many candidate Products autocomplete offers: a phone screen's worth. */
export const CANDIDATE_LIMIT = 8;

/**
 * A candidate Product. It carries its cheapest Listing's fields (`id` is what adding it puts on
 * the List), plus all the Product's Listings, cheapest first.
 */
export interface Candidate extends Listing {
  /** True when this Product was on the Household's List before (now or in the past), through any of its Listings. */
  previouslyAdded: boolean;
  listings: Listing[];
}

export function autocomplete(db: Database, household: number, query: string, limit = CANDIDATE_LIMIT): Candidate[] {
  const matches = searchListings(db, query, Number.POSITIVE_INFINITY, storesInUse(db, household));
  if (matches.length === 0) return [];
  const candidates = toCandidates(db, household, groupByProduct(db, household, matches));
  return [...candidates.filter((c) => c.previouslyAdded), ...candidates.filter((c) => !c.previouslyAdded)].slice(0, limit);
}

/**
 * Candidates for the Listings in `found` that the `shown` ones leave out, in the order found (the
 * live Jumbo search, #82). A Listing whose Product is shown already gets a Candidate of its own: a
 * shown row is never changed.
 */
export function candidatesBeyond(db: Database, household: number, shown: readonly Candidate[], found: readonly Listing[], limit = CANDIDATE_LIMIT): Candidate[] {
  const onShow = new Set(shown.flatMap((candidate) => candidate.listings.map((listing) => listing.id)));
  const unshown = found.filter((listing) => !onShow.has(listing.id));
  if (unshown.length === 0) return [];
  const groups = groupByProduct(db, household, unshown).map((group) =>
    group.listings.some((listing) => onShow.has(listing.id))
      ? { ...group, listings: group.listings.filter((listing) => unshown.some((u) => u.id === listing.id)) }
      : group,
  );
  return toCandidates(db, household, groups).slice(0, limit);
}

function toCandidates(db: Database, household: number, groups: readonly ProductGroup[]): Candidate[] {
  const added = everAddedListingIds(db, household);
  return groups.map((group): Candidate => ({
    ...group.listings[0]!,
    // Added as a Listing no search shows (one kept from Lidl) counts too.
    previouslyAdded: [...group.listings.map((listing) => listing.id), ...group.listingIds].some((id) => added.has(id)),
    listings: group.listings,
  }));
}

/**
 * The picker behind "+ same item at another Store" (#61): Listings the Item's Product could be
 * linked to. Only Listings of a Product that sells at none of the Stores the Item's Product already
 * sells at (so not linked yet, not its own Store, and linking cannot clash), never a Store brand
 * item. Search order, at most CANDIDATE_LIMIT.
 */
export function sameItemCandidates(db: Database, household: number, itemId: number, query: string, limit = CANDIDATE_LIMIT): Listing[] {
  const item = findItemOnList(db, itemId);
  if (item.kind !== 'product') throw new InvalidItemError('A Store brand item is never matched to another Store');
  const own = findListingById(db, item.product.listingId);
  if (!own || own.productId === null) return [];
  const ownGroup = new Set(effectiveListingIds(db, household, own.id));
  const stores = storesInUse(db, household);
  const ownStores = new Set(effectiveListings(db, household, own.id).map((l) => l.store.code).filter((code) => stores.includes(code)));

  const usable = searchListings(db, query, Number.POSITIVE_INFINITY, stores).filter(
    (l) => l.productId !== null && !ownGroup.has(l.id) && !isStoreBrand(l.store.code, l.name),
  );
  return usable
    .filter((l) => !effectiveListings(db, household, l.id).some((other) => ownStores.has(other.store.code)))
    .slice(0, limit);
}
