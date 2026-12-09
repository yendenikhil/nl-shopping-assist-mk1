/**
 * Dirk web GraphQL responses → Listings and Offers (Seam 2). Pure: no I/O, so it is tested against
 * recorded real responses. Reads both shapes the Connector asks for: `products(storeId, productIds)`
 * and `searchProducts` (whose price sits in `productAssortment`).
 *
 * Price fields (research notes, connectors.md):
 *   normalPrice  the regular shelf price → the Listing's price.
 *   offerPrice   0 when there is no Offer, otherwise the price of one item during it. Dirk's folder
 *                shows no multi-buys, so every Dirk Offer is a straight price.
 *   offers       the folder offer behind it, with its first and last day and its banner text.
 */
import type { SourceListing, SourceOffer } from '../price-source.ts';

interface DirkPrice {
  normalPrice?: number | null;
  offerPrice?: number | null;
  startDate?: string | null;
  endDate?: string | null;
  offers?: Array<{ bannerText?: string | null; startDate?: string | null; endDate?: string | null }> | null;
}

interface DirkProductInformation {
  headerText?: string | null;
  packaging?: string | null;
}

/** One product with its price, whichever query it came from. */
interface DirkProduct {
  productId: number;
  price: DirkPrice;
  information: DirkProductInformation;
}

interface DirkResponse {
  data?: {
    products?: Array<(DirkPrice & { productId: number; productInformation?: DirkProductInformation | null }) | null>;
    searchProducts?: {
      products: Array<{ product: DirkProductInformation & { productId: number; productAssortment?: DirkPrice | null } }>;
    };
  } | null;
  errors?: Array<{ message: string }>;
}

export interface DirkParsed {
  listings: SourceListing[];
  offers: SourceOffer[];
}

export class DirkError extends Error {}

export function parseDirkProducts(json: string): DirkParsed {
  const listings: SourceListing[] = [];
  const offers: SourceOffer[] = [];
  for (const product of readProducts(JSON.parse(json) as DirkResponse)) {
    const listing = toListing(product);
    if (!listing) continue;
    listings.push(listing);
    const offer = toOffer(product.price, listing);
    if (offer) offers.push(offer);
  }
  return { listings, offers };
}

/** The products in a response; ones Dirk doesn't sell come as null and are left out. */
function readProducts({ data, errors }: DirkResponse): DirkProduct[] {
  if (errors?.length) throw new DirkError(`Dirk: ${errors.map((e) => e.message).join('; ')}`);
  if (data?.products) {
    return data.products.flatMap((p) =>
      p?.productInformation ? [{ productId: p.productId, price: p, information: p.productInformation }] : [],
    );
  }
  if (data?.searchProducts) {
    return data.searchProducts.products.flatMap(({ product }) =>
      product.productAssortment
        ? [{ productId: product.productId, price: product.productAssortment, information: product }]
        : [],
    );
  }
  throw new DirkError('Dirk: response has no products');
}

/** The storeListingId is the productId, the same id the Baseline catalogue has for Dirk. */
function toListing({ productId, price, information }: DirkProduct): SourceListing | undefined {
  if (!information.headerText || !price.normalPrice || price.normalPrice <= 0) return undefined;
  const storeListingId = String(productId);
  return {
    store: 'dirk',
    storeListingId,
    name: information.headerText,
    priceCents: cents(price.normalPrice),
    sizeText: information.packaging ?? '',
    url: `https://www.dirk.nl/boodschappen/x/x/x/${storeListingId}`,
  };
}

function toOffer(price: DirkPrice, listing: SourceListing): SourceOffer | undefined {
  const priceCents = cents(price.offerPrice ?? 0);
  if (priceCents <= 0 || priceCents >= listing.priceCents) return undefined;
  const folderOffer = price.offers?.[0];
  const validFrom = day(folderOffer?.startDate ?? price.startDate);
  const validUntil = day(folderOffer?.endDate ?? price.endDate);
  if (!validFrom || !validUntil) return undefined;
  const voor = `voor ${(priceCents / 100).toFixed(2)}`;
  return {
    listing: { store: 'dirk', storeListingId: listing.storeListingId },
    mechanism: { kind: 'straight_price', priceCents },
    description: folderOffer?.bannerText ? `${folderOffer.bannerText} ${voor}` : voor,
    validFrom,
    validUntil,
    loyaltyCard: null,
  };
}

/** `2026-12-08T23:59:59.000+01:00` or `2026-12-08` → `2026-12-08`. Dirk gives Amsterdam time. */
function day(date: string | null | undefined): string | undefined {
  return date?.slice(0, 10);
}

function cents(euros: number): number {
  return Math.round(euros * 100);
}
