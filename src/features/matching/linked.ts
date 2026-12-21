/**
 * The Linked tab: the Household's Products sold at 2 or more Stores that it uses (on the List, or
 * bought before), automatic links included, since a wrong automatic link is the one most worth
 * catching. "Not the same" cuts a Listing off its Product for this Household and remembers the
 * decision as a "not same" pair, so it is never linked again for the Household (ADR-0011).
 */
import { type Database, transaction } from '../../db/database.ts';
import { effectiveListingIds, effectiveListings, effectiveProductId } from '../catalogue/effective-products.ts';
import { findListingById, type Listing } from '../catalogue/listings.ts';
import { listItems } from '../list/running-list.ts';
import { listPurchases } from '../trips/purchases.ts';
import { recordDecision, recordPairs } from './household-pairs.ts';
import { CannotLinkError, UnknownMatchError } from './review-queue.ts';

export interface LinkedProduct {
  productId: number;
  onList: boolean;
  boughtBefore: boolean;
  /** One Listing per Store, each with its Store link and price. */
  listings: Listing[];
}

export function linkedProducts(db: Database, household: number): LinkedProduct[] {
  const onListIds = listItems(db, household).flatMap((item) =>
    item.kind === 'product' ? [item.product.listingId, ...(item.fallback ? [item.fallback.listingId] : [])] : [],
  );
  const boughtIds = listPurchases(db, household).map((purchase) => purchase.listingId);
  const products = new Map<number, { listingId: number; onList: boolean; bought: boolean }>();
  const note = (listingId: number, field: 'onList' | 'bought') => {
    if (findListingById(db, listingId)?.productId == null) return;
    const group = effectiveListingIds(db, household, listingId)[0]!;
    products.set(group, { listingId, onList: false, bought: false, ...products.get(group), [field]: true });
  };
  for (const id of onListIds) note(id, 'onList');
  for (const id of boughtIds) note(id, 'bought');
  return [...products.values()].flatMap(({ listingId, onList, bought }) => {
    const own = effectiveListings(db, household, listingId);
    if (new Set(own.map((l) => l.store.code)).size < 2) return [];
    return [{ productId: effectiveProductId(db, household, listingId) as number, onList, boughtBefore: bought, listings: own }];
  });
}

/**
 * "Not the same": the Listing leaves its Product for this Household and becomes a Product of its
 * own; the pair is recorded as "not same". CannotLinkError when it is alone on its Product.
 */
export function unlinkListing(db: Database, household: number, listingId: number, now: Date): { productId: number; listings: Listing[] } {
  return transaction(db, () => {
    const listing = findListingById(db, listingId);
    if (!listing) throw new UnknownMatchError(`No Listing ${listingId}`);
    if (listing.productId === null) {
      throw new CannotLinkError('A Store brand item is never matched to a Product');
    }
    const others = effectiveListings(db, household, listingId).filter((l) => l.id !== listingId);
    if (others.length < 1) throw new CannotLinkError('It is not linked to another Listing');

    recordDecision(db, now, `unlinked ${listing.name} from ${others.map((o) => o.name).join(', ')}`, recordPairs(db, household, 'not_same', [listing], others), 'unlinked');
    return { productId: effectiveProductId(db, household, listingId) as number, listings: effectiveListings(db, household, listingId) };
  });
}
