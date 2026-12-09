/**
 * Hand-entered prices (#21). Vomar has no source beyond the Baseline catalogue (ADR-0001), and
 * that misses most of its range, so the shopper can type in Vomar's price for a Product. The
 * price is stored as the Product's Vomar Listing (`upsertHandEnteredListing`), so Validation
 * compares it like any other price. It is never refreshed, so after STALE_AFTER_DAYS it is
 * flagged stale wherever it is shown; entering it again makes it fresh.
 */
import { transaction, type Database } from '../../db/database.ts';
import type { StoreCode } from '../../stores.ts';
import {
  findHandEnteredListings,
  findListingById,
  findListingsOfProducts,
  type Listing,
  upsertHandEnteredListing,
} from '../catalogue/listings.ts';
import type { PackSize, UnitPrice } from '../catalogue/pack-size.ts';
import { recordPricePoint } from '../catalogue/price-history.ts';
import { isSoldNow } from '../catalogue/products.ts';

/** Stores whose prices may be entered by hand: those with no Connector. */
export const HAND_ENTERED_STORES: readonly StoreCode[] = ['vomar'];

export const STALE_AFTER_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Highest price accepted (€ 1000), to catch a price typed in the wrong unit. */
const MAX_PRICE_CENTS = 100_000;

export interface HandEnteredPriceView {
  /** The Listing that carries the price; it appears as an option in Validation. */
  listingId: number;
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
/** The catalogue already sells the Product at that Store, so its price comes from there. */
export class PriceInCatalogueError extends Error {}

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

  const inCatalogue = findListingsOfProducts(db, [productId]).find(
    (l) => l.store.code === storeCode && !l.handEntered && isSoldNow(db, l),
  );
  if (inCatalogue) {
    throw new PriceInCatalogueError(`${inCatalogue.store.name} already sells this Product in the catalogue`);
  }

  const saved = transaction(db, () => {
    const entry = { store: storeCode, productId, name: listing.name, sizeText: listing.sizeText, priceCents };
    const { id, storeListingId } = upsertHandEnteredListing(db, entry, now);
    recordPricePoint(db, { ...entry, storeListingId, url: '' }, now);
    return id;
  });
  return toView(findListingById(db, saved)!, now);
}

export function listHandEnteredPrices(db: Database, now: Date): HandEnteredPriceView[] {
  return findHandEnteredListings(db).map((listing) => toView(listing, now));
}

/** Whether the Listing's price was entered by hand more than STALE_AFTER_DAYS before `now`. */
export function isStale(listing: Pick<Listing, 'handEntered' | 'updatedAt'>, now: Date): boolean {
  return listing.handEntered && now.getTime() - Date.parse(listing.updatedAt) > STALE_AFTER_DAYS * DAY_MS;
}

function toView(listing: Listing, now: Date): HandEnteredPriceView {
  return {
    listingId: listing.id,
    productId: listing.productId!,
    store: listing.store,
    name: listing.name,
    packSize: listing.packSize,
    unitPrice: listing.unitPrice,
    priceCents: listing.priceCents,
    enteredAt: listing.updatedAt,
    stale: isStale(listing, now),
  };
}
