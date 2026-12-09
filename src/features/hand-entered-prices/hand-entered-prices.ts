/**
 * Hand-entered prices (#21, #33). Vomar has no source beyond the Baseline catalogue (ADR-0001), and
 * that misses most of its range, so the shopper can type in Vomar's price for a Product. The
 * price is stored against the Product at the Store (`upsertHandEnteredListing`), next to whatever a
 * price source says: it never replaces or blocks the fetched price. Validation compares the
 * freshest non-stale one (`atComparisonPrice`). A hand-entered price is never refreshed, so after
 * STALE_AFTER_DAYS it is flagged stale wherever it is shown; entering it again makes it fresh.
 */
import { transaction, type Database } from '../../db/database.ts';
import type { StoreCode } from '../../stores.ts';
import {
  findHandEnteredListings,
  findListingById,
  type Listing,
  upsertHandEnteredListing,
} from '../catalogue/listings.ts';
import type { PackSize, UnitPrice } from '../catalogue/pack-size.ts';
import { listingsOfProduct } from '../catalogue/products.ts';
import { recordPricePoint } from '../catalogue/price-history.ts';
import { isOlderThanStaleLimit, STALE_AFTER_DAYS } from '../catalogue/parallel-prices.ts';

/** Stores whose prices may be entered by hand: those with no Connector. */
export const HAND_ENTERED_STORES: readonly StoreCode[] = ['vomar'];

export { STALE_AFTER_DAYS };
/** Highest price accepted (€ 1000), to catch a price typed in the wrong unit. */
const MAX_PRICE_CENTS = 100_000;

export interface HandEnteredPriceView {
  /** The Listing that stores the price (`hand:<productId>`); it is the option in Validation while the Store has no real Listing. */
  listingId: number;
  /** The Store's real Listing of the Product that shows this price next to its fetched one; null while there is none. */
  attachedListingId: number | null;
  productId: number;
  store: { code: StoreCode; name: string };
  name: string;
  packSize: PackSize | null;
  unitPrice: UnitPrice | null;
  priceCents: number;
  enteredAt: string;
  /** Entered more than STALE_AFTER_DAYS ago. */
  stale: boolean;
}

export interface HandEnteredPriceInput {
  /** Any Listing of the Product, e.g. the one the Item was picked as. */
  listingId: unknown;
  store: unknown;
  priceCents: unknown;
}

export class InvalidHandEnteredPriceError extends Error {}

export function enterHandPrice(db: Database, now: Date, input: HandEnteredPriceInput): HandEnteredPriceView {
  const { listingId, store, priceCents } = input;
  if (!HAND_ENTERED_STORES.includes(store as StoreCode)) {
    throw new InvalidHandEnteredPriceError(`Prices can only be entered by hand for ${HAND_ENTERED_STORES.join(', ')}`);
  }
  if (typeof priceCents !== 'number' || !Number.isInteger(priceCents) || priceCents <= 0 || priceCents > MAX_PRICE_CENTS) {
    throw new InvalidHandEnteredPriceError(`priceCents must be a whole number of cents, 1 to ${MAX_PRICE_CENTS}`);
  }
  const listing = typeof listingId === 'number' ? findListingById(db, listingId) : undefined;
  if (!listing || listing.handEntered) throw new InvalidHandEnteredPriceError(`No Listing ${String(listingId)}`);
  if (listing.productId === null) {
    throw new InvalidHandEnteredPriceError('A Store brand Listing is only sold at its own Store');
  }
  const productId = listing.productId;
  const storeCode = store as StoreCode;

  const saved = transaction(db, () => {
    const entry = { store: storeCode, productId, name: listing.name, sizeText: listing.sizeText, priceCents };
    const { id, storeListingId } = upsertHandEnteredListing(db, entry, now);
    recordPricePoint(db, { ...entry, storeListingId, url: '' }, now);
    return id;
  });
  return toView(db, findListingById(db, saved)!, now);
}

export function listHandEnteredPrices(db: Database, now: Date): HandEnteredPriceView[] {
  return findHandEnteredListings(db).map((listing) => toView(db, listing, now));
}

function toView(db: Database, listing: Listing, now: Date): HandEnteredPriceView {
  const attached = listingsOfProduct(db, listing.productId!).find(
    (l) => l.store.code === listing.store.code && !l.handEntered,
  );
  return {
    listingId: listing.id,
    attachedListingId: attached?.id ?? null,
    productId: listing.productId!,
    store: listing.store,
    name: listing.name,
    packSize: listing.packSize,
    unitPrice: listing.unitPrice,
    priceCents: listing.priceCents,
    enteredAt: listing.updatedAt,
    stale: isOlderThanStaleLimit(listing.updatedAt, now),
  };
}
