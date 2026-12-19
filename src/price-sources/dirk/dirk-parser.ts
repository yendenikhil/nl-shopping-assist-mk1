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
import { type FolderOffer, type SourceListing, type SourceOffer, StoreBlockedError } from '../price-source.ts';
import { parseStoreJson } from '../store-answers.ts';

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
  for (const product of readProducts(parseStoreJson(json, 'Dirk') as DirkResponse)) {
    const listing = toListing(product);
    if (!listing) continue;
    listings.push(listing);
    const offer = toOffer(product.price, listing);
    if (offer) offers.push(offer);
  }
  return { listings, offers };
}

/** The product ids in dirk.nl's products sitemap: the last part of each product page's address. */
export function parseDirkSitemap(xml: string): number[] {
  const ids = [...xml.matchAll(/<loc>[^<]*\/boodschappen\/[^<]*\/(\d+)<\/loc>/g)].map((match) => Number(match[1]));
  if (ids.length === 0) throw new StoreBlockedError('Dirk: the products sitemap holds no products');
  return ids;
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
  throw new StoreBlockedError('Dirk: response has no products');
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
    url: productUrl(storeListingId),
  };
}

function toOffer(price: DirkPrice, listing: SourceListing): SourceOffer | undefined {
  const priceCents = cents(price.offerPrice ?? 0);
  if (priceCents <= 0 || priceCents >= listing.priceCents) return undefined;
  const folderOffer = price.offers?.[0];
  const validFrom = day(folderOffer?.startDate ?? price.startDate);
  const validUntil = day(folderOffer?.endDate ?? price.endDate);
  if (!validFrom || !validUntil) return undefined;
  return {
    listing: { store: 'dirk', storeListingId: listing.storeListingId },
    mechanism: { kind: 'straight_price', priceCents },
    description: offerText(folderOffer?.bannerText, priceCents),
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

interface DirkFolderResponse {
  data?: { offersBySection?: Array<{ offers?: Array<DirkFolderOffer | null> | null } | null> | null } | null;
  errors?: Array<{ message: string }>;
}

interface DirkFolderOffer {
  description?: string | null;
  bannerText?: string | null;
  actionPrice?: number | null;
  disclaimerStartDate?: string | null;
  disclaimerEndDate?: string | null;
  articles?: Array<{ productId: number; offerPrice?: number | null; productInformation?: { headerText?: string | null } | null } | null> | null;
}

/**
 * Dirk's `offersBySection` (the aanbiedingen page, all sections) → the Offer folder (GLOSSARY:
 * Offer folder). An aanbiedingen entry covers one or more products; each product is its own Offer
 * at its own `offerPrice` (the entry's `actionPrice` is not always the product's). The text is the
 * banner and price, as for a Listing's Offer. An entry with no products is kept as a group at its
 * `actionPrice`. A product in two entries with the same text and dates counts once.
 */
export function parseDirkFolder(json: string): FolderOffer[] {
  const { data, errors } = JSON.parse(json) as DirkFolderResponse;
  if (errors?.length) throw new DirkError(`Dirk: ${errors.map((e) => e.message).join('; ')}`);
  if (!data?.offersBySection) throw new DirkError('Dirk: response has no offers');
  const folder: FolderOffer[] = [];
  const seen = new Set<string>();
  const add = (offer: FolderOffer) => {
    const key = `${offer.storeListingId ?? offer.name}|${offer.description}|${offer.validFrom}|${offer.validUntil}`;
    if (seen.has(key)) return;
    seen.add(key);
    folder.push(offer);
  };
  for (const section of data.offersBySection) {
    for (const entry of section?.offers ?? []) {
      const validFrom = day(entry?.disclaimerStartDate);
      const validUntil = day(entry?.disclaimerEndDate);
      if (!entry || !validFrom || !validUntil) continue;
      const articles = (entry.articles ?? []).flatMap((a) => (a ? [a] : []));
      for (const article of articles) {
        const priceCents = cents(article.offerPrice ?? 0);
        const name = article.productInformation?.headerText;
        if (priceCents <= 0 || !name) continue;
        add({
          store: 'dirk',
          storeListingId: String(article.productId),
          name,
          url: productUrl(String(article.productId)),
          mechanism: { kind: 'straight_price', priceCents },
          description: offerText(entry.bannerText, priceCents),
          validFrom,
          validUntil,
          loyaltyCard: null,
        });
      }
      const groupCents = cents(entry.actionPrice ?? 0);
      if (articles.length === 0 && entry.description && groupCents > 0) {
        add({
          store: 'dirk',
          name: entry.description,
          url: null,
          mechanism: { kind: 'straight_price', priceCents: groupCents },
          description: offerText(entry.bannerText, groupCents),
          validFrom,
          validUntil,
          loyaltyCard: null,
        });
      }
    }
  }
  return folder;
}

function productUrl(storeListingId: string): string {
  return `https://www.dirk.nl/boodschappen/x/x/x/${storeListingId}`;
}

/** `STUNTPRIJS voor 0.89`, or `voor 0.89` when Dirk gave no banner. */
function offerText(bannerText: string | null | undefined, priceCents: number): string {
  const voor = `voor ${(priceCents / 100).toFixed(2)}`;
  return bannerText ? `${bannerText} ${voor}` : voor;
}
