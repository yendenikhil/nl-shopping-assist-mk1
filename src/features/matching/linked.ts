/**
 * The Linked tab: Products sold at 2 or more Stores that the shopper uses (on the List, or bought
 * before), automatic links included, since a wrong automatic link is the one most worth catching.
 * "Not the same" separates a Listing from its Product and remembers the decision as a rejected
 * Match, so Matching never links the pair again.
 */
import { type Database, transaction } from '../../db/database.ts';
import { findListingById, findListingsOfProducts, type Listing, setListingProduct } from '../catalogue/listings.ts';
import { householdIds } from '../households/households.ts';
import { listPurchases } from '../trips/purchases.ts';
import { recordPairs } from './household-pairs.ts';
import { createProduct } from './products.ts';
import { CannotLinkError, productIdsOnList, UnknownMatchError } from './review-queue.ts';

export interface LinkedProduct {
  productId: number;
  onList: boolean;
  boughtBefore: boolean;
  /** One Listing per Store, each with its Store link and price. */
  listings: Listing[];
}

export function linkedProducts(db: Database): LinkedProduct[] {
  const onList = new Set(productIdsOnList(db));
  const bought = new Set<number>();
  for (const purchase of householdIds(db).flatMap((household) => listPurchases(db, household))) {
    const productId = findListingById(db, purchase.listingId)?.productId;
    if (productId != null) bought.add(productId);
  }
  const used = [...new Set([...onList, ...bought])];
  const listings = findListingsOfProducts(db, used);
  return used.flatMap((productId) => {
    const own = listings.filter((l) => l.productId === productId);
    if (new Set(own.map((l) => l.store.code)).size < 2) return [];
    return [{ productId, onList: onList.has(productId), boughtBefore: bought.has(productId), listings: own }];
  });
}

/**
 * "Not the same": the Listing leaves its Product and becomes a Product of its own; the pair is
 * recorded as a rejected Match. CannotLinkError when it is alone on its Product.
 */
export function unlinkListing(db: Database, household: number, listingId: number, now: Date): { productId: number; listings: Listing[] } {
  return transaction(db, () => {
    const listing = findListingById(db, listingId);
    if (!listing) throw new UnknownMatchError(`No Listing ${listingId}`);
    if (listing.productId === null) {
      throw new CannotLinkError('A Store brand item is never matched to a Product');
    }
    const oldProductId = listing.productId;
    if (findListingsOfProducts(db, [oldProductId]).length < 2) throw new CannotLinkError('It is not linked to another Listing');

    const old = db.prepare('SELECT brand, good_key FROM products WHERE id = ?').get(oldProductId) as { brand: string; good_key: string };
    const stamp = now.toISOString();
    const productId = createProduct(db, old.brand, old.good_key, stamp);
    setListingProduct(db, listingId, productId);
    recordPairs(db, household, 'not_same', [listing], findListingsOfProducts(db, [oldProductId]));
    db.prepare(
      `INSERT INTO matches (listing_id, product_id, status, score, differences, created_at, decided_at)
       VALUES (?, ?, 'rejected', 0, '[]', ?, ?) ON CONFLICT (listing_id, product_id) DO UPDATE SET
         status = 'rejected', decided_at = excluded.decided_at`,
    ).run(listingId, oldProductId, stamp, stamp);
    return { productId, listings: findListingsOfProducts(db, [productId]) };
  });
}
