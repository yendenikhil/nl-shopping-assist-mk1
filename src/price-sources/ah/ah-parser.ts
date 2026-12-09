/**
 * AH mobile API responses → Listings and Offers (Seam 2). Pure: no I/O, so it is tested against
 * recorded real responses. Reads the REST product shape used by `product/search/v2` (an object
 * with `products`) and `product/search/v2/products?ids=` (a bare array).
 *
 * Price fields (research notes, connectors.md):
 *   priceBeforeBonus  the regular shelf price, always present → the Listing's price.
 *   currentPrice      set only when a Bonus changes the single-item price; null both without a
 *                     Bonus and for multi-buy Bonuses (1+1, 2e halve prijs, 2 voor €X).
 *   discountLabels    the structured mechanism. Used instead of parsing `bonusMechanism`, whose
 *                     casing and wording vary.
 * The Unit price is not read from `unitPriceDescription` (it is null on some Bonuses): the app
 * derives it from `salesUnitSize`, as for every Store.
 */
import type { OfferMechanism, SourceListing, SourceOffer } from '../price-source.ts';

interface AhDiscountLabel {
  code: string;
  defaultDescription?: string | null;
  count?: number | null;
  freeCount?: number | null;
  price?: number | null;
  amount?: number | null;
  percentage?: number | null;
}

interface AhProduct {
  webshopId: number;
  title: string;
  salesUnitSize?: string | null;
  priceBeforeBonus?: number | null;
  currentPrice?: number | null;
  bonusMechanism?: string | null;
  bonusStartDate?: string | null;
  bonusEndDate?: string | null;
  promotionType?: string | null;
  discountLabels?: AhDiscountLabel[] | null;
  isSponsored?: boolean | null;
  orderAvailabilityStatus?: string | null;
}

export interface AhParsed {
  listings: SourceListing[];
  offers: SourceOffer[];
}

export interface AhParseOptions {
  /** Leave out sponsored products (ads AH injects into search results). */
  skipSponsored?: boolean;
}

export function parseAhProducts(json: string, options: AhParseOptions = {}): AhParsed {
  const parsed = JSON.parse(json) as AhProduct[] | { products?: AhProduct[] };
  const products = Array.isArray(parsed) ? parsed : (parsed.products ?? []);
  const listings: SourceListing[] = [];
  const offers: SourceOffer[] = [];
  for (const product of products) {
    if (options.skipSponsored && product.isSponsored) continue;
    const listing = toListing(product);
    if (!listing) continue;
    listings.push(listing);
    const offer = toOffer(product, listing);
    if (offer) offers.push(offer);
  }
  return { listings, offers };
}

/** `wi` + webshopId, the same id the Baseline catalogue derives from AH product URLs. */
export function ahStoreListingId(webshopId: number): string {
  return `wi${webshopId}`;
}

/** The webshopId in an AH storeListingId, or undefined if it isn't one. */
export function ahWebshopId(storeListingId: string): number | undefined {
  const match = /^wi(\d+)$/.exec(storeListingId);
  return match ? Number(match[1]) : undefined;
}

function toListing(product: AhProduct): SourceListing | undefined {
  if (typeof product.webshopId !== 'number' || typeof product.priceBeforeBonus !== 'number') return undefined;
  if (product.orderAvailabilityStatus === 'NOT_IN_ASSORTMENT') return undefined;
  const storeListingId = ahStoreListingId(product.webshopId);
  return {
    store: 'ah',
    storeListingId,
    name: product.title,
    priceCents: cents(product.priceBeforeBonus),
    sizeText: product.salesUnitSize ?? '',
    url: `https://www.ah.nl/producten/product/${storeListingId}`,
  };
}

/**
 * The national in-store Bonus, if any. Online-only promotions (AHONLINE: bundles, "volume
 * voordeel" multipacks) are not Offers in the shop, and labels like `Feestfavoriet` reduce
 * nothing. The anonymous token never sees personal Bonus.
 */
function toOffer(product: AhProduct, listing: SourceListing): SourceOffer | undefined {
  if (product.promotionType !== 'NATIONAL' || !product.bonusStartDate || !product.bonusEndDate) return undefined;
  for (const label of product.discountLabels ?? []) {
    const mechanism = toMechanism(label, product, listing.priceCents);
    if (!mechanism) continue;
    return {
      listing: { store: 'ah', storeListingId: listing.storeListingId },
      mechanism,
      description: label.defaultDescription ?? product.bonusMechanism ?? '',
      validFrom: product.bonusStartDate,
      validUntil: product.bonusEndDate,
      loyaltyCard: 'bonuskaart',
    };
  }
  return undefined;
}

function toMechanism(label: AhDiscountLabel, product: AhProduct, regularCents: number): OfferMechanism | undefined {
  const current = typeof product.currentPrice === 'number' ? cents(product.currentPrice) : undefined;
  switch (label.code) {
    case 'DISCOUNT_X_PLUS_Y_FREE':
      return positive(label.count) && positive(label.freeCount)
        ? { kind: 'n_plus_m_free', buy: label.count, free: label.freeCount }
        : undefined;
    case 'DISCOUNT_ONE_HALF_PRICE':
      return { kind: 'nth_item_percent_off', nth: positive(label.count) ? label.count : 2, percentOff: 50 };
    case 'DISCOUNT_X_FOR_Y':
      return positive(label.count) && positive(label.price)
        ? { kind: 'n_for_price', count: label.count, priceCents: cents(label.price) }
        : undefined;
    case 'DISCOUNT_FIXED_PRICE':
      return straightPrice(positive(label.price) ? cents(label.price) : current, regularCents);
    case 'DISCOUNT_PERCENTAGE':
      return straightPrice(
        current ?? (positive(label.percentage) ? Math.round(regularCents * (1 - label.percentage / 100)) : undefined),
        regularCents,
      );
    case 'DISCOUNT_AMOUNT':
      return straightPrice(current ?? (positive(label.amount) ? regularCents - cents(label.amount) : undefined), regularCents);
    case 'DISCOUNT_BONUS':
      return straightPrice(current, regularCents);
    default:
      // DISCOUNT_BUNDLE, DISCOUNT_BUNDLE_BULK (online only), DISCOUNT_FESTIVE_FAVOURITE (a label).
      return undefined;
  }
}

/** A straight price is only an Offer if it is below the shelf price. */
function straightPrice(priceCents: number | undefined, regularCents: number): OfferMechanism | undefined {
  return priceCents !== undefined && priceCents > 0 && priceCents < regularCents
    ? { kind: 'straight_price', priceCents }
    : undefined;
}

function positive(value: number | null | undefined): value is number {
  return typeof value === 'number' && value > 0;
}

function cents(euros: number): number {
  return Math.round(euros * 100);
}
