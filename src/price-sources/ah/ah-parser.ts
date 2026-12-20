/**
 * AH mobile API responses → Listings and Offers (Seam 2). Pure: no I/O, so it is tested against
 * recorded real responses. Reads the REST product shape used by `product/search/v2` (an object
 * with `products`) and `product/search/v2/products?ids=` (a bare array). For the Catalogue
 * refresh, an answer without the expected data counts as a block (StoreBlockedError).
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
import { type FolderOffer, type OfferMechanism, type SourceListing, type SourceOffer, StoreBlockedError } from '../price-source.ts';
import { parseStoreJson } from '../store-answers.ts';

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
  /** The products AH sells but gives no price for, by storeListingId: they are no Listings. */
  unpriced: string[];
}

export interface AhParseOptions {
  /** Leave out sponsored products (ads AH injects into search results). */
  skipSponsored?: boolean;
}

export function parseAhProducts(json: string, options: AhParseOptions = {}): AhParsed {
  const parsed = JSON.parse(json) as AhProduct[] | { products?: AhProduct[] };
  return toParsed(Array.isArray(parsed) ? parsed : (parsed.products ?? []), options);
}

/** The answer to a lookup by id: a bare array, without the ids AH does not have. */
export function parseAhProductsById(json: string): AhParsed {
  const products = parseStoreJson(json, 'AH');
  if (!Array.isArray(products)) throw new StoreBlockedError('AH: the answer holds no products');
  return toParsed(products as AhProduct[]);
}

function toParsed(products: readonly AhProduct[], options: AhParseOptions = {}): AhParsed {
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
  return { listings, offers, unpriced: unpricedIds(products) };
}

function unpricedIds(products: readonly AhProduct[]): string[] {
  return products.flatMap((p) => (isSold(p) && !hasPrice(p) ? [ahStoreListingId(p.webshopId)] : []));
}

/** AH still lists a product it no longer sells, with its last price. */
function isSold(product: AhProduct): boolean {
  return typeof product.webshopId === 'number' && !GONE_STATUSES.has(product.orderAvailabilityStatus ?? '');
}

function hasPrice(product: AhProduct): product is AhProduct & { priceBeforeBonus: number } {
  return typeof product.priceBeforeBonus === 'number' && product.priceBeforeBonus > 0;
}

/** One page of a category listing: the products AH reports on it, and how many pages there are. */
export interface AhCategoryPage {
  /** The Listings AH sells among them. */
  listings: SourceListing[];
  /** The webshopId of every product on the page, one that is no longer sold or has no price included. */
  webshopIds: number[];
  unpriced: string[];
  totalPages: number;
}

export function parseAhCategoryPage(json: string): AhCategoryPage {
  const { products, page } = parseStoreJson(json, 'AH') as { products?: AhProduct[]; page?: { totalPages?: number } };
  if (!Array.isArray(products) || typeof page?.totalPages !== 'number') {
    throw new StoreBlockedError('AH: the answer holds no products');
  }
  return {
    listings: products.flatMap((product) => toListing(product) ?? []),
    webshopIds: products.map((product) => product.webshopId),
    unpriced: unpricedIds(products),
    totalPages: page.totalPages,
  };
}

/** `wi` + webshopId, as in AH's product URLs. */
export function ahStoreListingId(webshopId: number): string {
  return `wi${webshopId}`;
}

/** The webshopId in an AH storeListingId, or undefined if it isn't one. */
export function ahWebshopId(storeListingId: string): number | undefined {
  const match = /^wi(\d+)$/.exec(storeListingId);
  return match ? Number(match[1]) : undefined;
}

/** The assortment statuses of a product AH no longer sells. */
const GONE_STATUSES = new Set(['NOT_IN_ASSORTMENT', 'NO_LONGER_IN_ASSORTMENT']);

function toListing(product: AhProduct): SourceListing | undefined {
  if (!isSold(product) || !hasPrice(product)) return undefined;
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

interface AhBonusGroup {
  segmentDescription?: string | null;
  discountDescription?: string | null;
  bonusStartDate?: string | null;
  bonusEndDate?: string | null;
  promotionType?: string | null;
  discountLabels?: AhDiscountLabel[] | null;
  products?: AhProduct[] | null;
}

interface AhBonusSection {
  bonusGroupOrProducts?: Array<{ bonusGroup?: AhBonusGroup; product?: AhProduct }>;
}

/**
 * The section paths of the Offer folder (`bonuspage/v3/metadata`): one per category of the
 * national Bonus, for every period listed (this week, and the next once AH publishes it).
 * The "Uitgelicht" spotlight repeats offers of the categories, and AHONLINE, Gall & Gall and Etos
 * are not the supermarket's national Bonus, so only `bonusType: NATIONAL` sections count.
 */
export function parseAhBonusSectionPaths(json: string): string[] {
  const meta = JSON.parse(json) as {
    periods?: Array<{ tabs?: Array<{ urlMetadataList?: Array<{ url?: string; bonusType?: string }> }> }>;
  };
  const paths = (meta.periods ?? [])
    .flatMap((period) => period.tabs ?? [])
    .flatMap((tab) => tab.urlMetadataList ?? [])
    .flatMap((entry) => (entry.bonusType === 'NATIONAL' && entry.url ? [entry.url] : []));
  return [...new Set(paths)];
}

/** Reductions that are not a price: a label like Feestfavoriet, or a fallback text. */
const NOT_A_REDUCTION = new Set(['DISCOUNT_FESTIVE_FAVOURITE', 'DISCOUNT_FALLBACK', 'DISCOUNT_BUNDLE', 'DISCOUNT_BUNDLE_BULK', 'DISCOUNT_ACTION']);

/**
 * One section of the Offer folder → its Offers (GLOSSARY: Offer folder). An entry is a product,
 * with its shelf price, or a group ("Alle AH Roomboter 250 gram") with a text and, so far
 * always, no product list. Only national Offers; online-only ones are marked "Online only: …" in
 * the name even though AH files them as national. The same Offer may come in several sections.
 */
export function parseAhBonusSection(json: string): FolderOffer[] {
  const section = JSON.parse(json) as AhBonusSection;
  const offers: FolderOffer[] = [];
  for (const entry of section.bonusGroupOrProducts ?? []) {
    if (entry.product) offers.push(...productFolderOffer(entry.product));
    if (entry.bonusGroup) offers.push(...groupFolderOffers(entry.bonusGroup));
  }
  return offers;
}

function isOnlineOnly(name: string): boolean {
  return /^online only\b/i.test(name.trim());
}

function productFolderOffer(product: AhProduct): FolderOffer[] {
  if (isOnlineOnly(product.title)) return [];
  const listing = toListing(product);
  const offer = listing && toOffer(product, listing);
  if (!listing || !offer) return [];
  return [
    {
      store: 'ah',
      storeListingId: listing.storeListingId,
      name: listing.name,
      url: listing.url,
      mechanism: offer.mechanism,
      description: offer.description,
      validFrom: offer.validFrom,
      validUntil: offer.validUntil,
      loyaltyCard: offer.loyaltyCard,
    },
  ];
}

function groupFolderOffers(group: AhBonusGroup): FolderOffer[] {
  const name = group.segmentDescription ?? '';
  if (!name || isOnlineOnly(name) || group.promotionType !== 'NATIONAL') return [];
  if (!group.bonusStartDate || !group.bonusEndDate) return [];
  const label = (group.discountLabels ?? [])[0];
  if (!label || NOT_A_REDUCTION.has(label.code)) return [];
  const shown = group.products?.flatMap(productFolderOffer) ?? [];
  if (shown.length > 0) return shown;
  return [
    {
      store: 'ah',
      name,
      url: null,
      // A group has no shelf price: "voor 0.99" is a mechanism, "25% korting" is only text.
      mechanism: toMechanism(label, {}, Number.POSITIVE_INFINITY) ?? null,
      description: label.defaultDescription ?? group.discountDescription ?? '',
      validFrom: group.bonusStartDate,
      validUntil: group.bonusEndDate,
      loyaltyCard: 'bonuskaart',
    },
  ];
}

function toMechanism(label: AhDiscountLabel, product: Pick<AhProduct, 'currentPrice'>, regularCents: number): OfferMechanism | undefined {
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
