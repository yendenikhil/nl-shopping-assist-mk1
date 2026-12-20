/**
 * The Dirk Connector (ADR-0007): Listings and Offers from the GraphQL gateway behind dirk.nl.
 * Endpoints and fields are in how-it-works ("Dirk Connector").
 *
 * - Prices are NOT branch-specific: every request uses the website's own price store id (66). The
 *   household's Dirk Home branch is only kept for display (see how-it-works for why).
 * - Listings and Offers for given refs: `products(storeId, productIds)`, 50 ids per request. One
 *   response carries both, so `fetchOffers` right after `fetchListings` for the same refs reuses it.
 * - Without refs it returns nothing: the app only refreshes Listings it already knows. The whole
 *   week's aanbiedingen are `fetchOfferFolder` (`offersBySection`, one request, every section).
 * - The whole range (`fetchRange`): the ids in the products sitemap and every known one, priced
 *   by the same `products` query.
 * - Every request goes through PoliteHttp (one at a time, at least 1 s apart). No API key is
 *   needed, and the User-Agent names this app.
 */
import type { Connector, FolderOffer, HealthStatus, ListingRef, SourceListing, SourceOffer } from '../price-source.ts';
import { PoliteHttp } from '../polite-http.ts';
import { statusError } from '../store-answers.ts';
import { type DirkParsed, parseDirkFolder, parseDirkProducts, parseDirkSitemap } from './dirk-parser.ts';
import { USER_AGENT } from '../user-agent.ts';

const GATEWAY = 'https://web-gateway.dirk.nl/graphql';
const SITEMAP = 'https://www.dirk.nl/products-sitemap.xml';
/** The `storeId` the dirk.nl front end prices with. It is not a branch number. */
export const DIRK_PRICE_STORE_ID = 66;
const BATCH_SIZE = 50;
/** A product that has been in the range for years (Zuivelmeester Roomboter), for the health check. */
const HEALTH_CHECK_PRODUCT_ID = 93179;

const HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json',
  origin: 'https://www.dirk.nl',
  referer: 'https://www.dirk.nl/',
  'user-agent': USER_AGENT,
};

const SITEMAP_HEADERS = { accept: 'application/xml', 'user-agent': HEADERS['user-agent'] };

const PRODUCTS_QUERY = `query Products($storeId: Int!, $productIds: [Int!]!) {
  products(storeId: $storeId, productIds: $productIds) {
    productId normalPrice offerPrice startDate endDate
    offers { bannerText startDate endDate }
    productInformation { headerText packaging }
  }
}`;

/** The aanbiedingen page's own query: with no `sectionIds` and no `date` it is every section, this week. */
const FOLDER_QUERY = `query OfferFolder {
  offersBySection {
    offers {
      description bannerText actionPrice disclaimerStartDate disclaimerEndDate
      articles { productId offerPrice productInformation { headerText } }
    }
  }
}`;

const SEARCH_QUERY = `query Search($search: String!, $limit: Int, $storeId: Int!) {
  searchProducts(search: $search, limit: $limit) {
    products { product {
      productId headerText packaging
      productAssortment(storeId: $storeId) { normalPrice offerPrice startDate endDate }
    } }
  }
}`;

export interface DirkConnectorOptions {
  http?: PoliteHttp;
}

export class DirkConnector implements Connector {
  readonly name = 'dirk-connector';
  readonly store = 'dirk' as const;
  readonly batchSize = BATCH_SIZE;
  private readonly http: PoliteHttp;
  /** The last products response, kept for the `fetchOffers` call that follows `fetchListings`. */
  private lastFetch: { key: string; parsed: DirkParsed } | undefined;

  constructor(options: DirkConnectorOptions = {}) {
    this.http = options.http ?? new PoliteHttp();
  }

  async search(query: string): Promise<SourceListing[]> {
    const search = query.trim();
    if (!search) return [];
    return (await this.query(SEARCH_QUERY, { search, limit: 30, storeId: DIRK_PRICE_STORE_ID })).listings;
  }

  async fetchListings(refs?: readonly ListingRef[]): Promise<SourceListing[]> {
    const ids = productIds(refs);
    if (ids.length === 0) return [];
    const parsed = await this.fetchProducts(ids);
    this.lastFetch = { key: ids.join(','), parsed };
    return parsed.listings;
  }

  async fetchOffers(refs?: readonly ListingRef[]): Promise<SourceOffer[]> {
    const ids = productIds(refs);
    if (ids.length === 0) return [];
    const reused = this.lastFetch?.key === ids.join(',') ? this.lastFetch.parsed : undefined;
    this.lastFetch = undefined;
    return (reused ?? (await this.fetchProducts(ids))).offers;
  }

  /** The whole week's aanbiedingen in one request. Rejects when Dirk cannot be read, so the caller keeps the last folder. */
  async fetchOfferFolder(): Promise<FolderOffer[]> {
    return parseDirkFolder(await this.post(FOLDER_QUERY, {}));
  }

  /**
   * The products in the sitemap and every known one: the sitemap leaves out products Dirk still
   * sells, so only a product Dirk does not price by id is gone.
   */
  async fetchRange(known: readonly ListingRef[]): Promise<SourceListing[]> {
    const res = await this.http.request(SITEMAP, { headers: SITEMAP_HEADERS });
    if (!res.ok) throw await statusError(res, `Dirk sitemap: HTTP ${res.status}`);
    const ids = new Set([...parseDirkSitemap(await res.text()), ...productIds(known)]);
    return (await this.fetchProducts([...ids])).listings;
  }

  async healthCheck(): Promise<HealthStatus> {
    try {
      const { listings } = await this.fetchProducts([HEALTH_CHECK_PRODUCT_ID]);
      return listings.length > 0 ? { ok: true } : { ok: false, error: 'Dirk gave no price for a known product' };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  }

  /** Listings and Offers for these products, keeping only the ones asked for. */
  private async fetchProducts(ids: readonly number[]): Promise<DirkParsed> {
    const wanted = new Set(ids.map(String));
    const result: DirkParsed = { listings: [], offers: [] };
    for (let i = 0; i < ids.length; i += BATCH_SIZE) {
      const variables = { storeId: DIRK_PRICE_STORE_ID, productIds: ids.slice(i, i + BATCH_SIZE) };
      const parsed = await this.query(PRODUCTS_QUERY, variables);
      result.listings.push(...parsed.listings.filter((l) => wanted.has(l.storeListingId)));
      result.offers.push(...parsed.offers.filter((o) => wanted.has(o.listing.storeListingId)));
    }
    return result;
  }

  private async query(query: string, variables: Record<string, unknown>): Promise<DirkParsed> {
    return parseDirkProducts(await this.post(query, variables));
  }

  private async post(query: string, variables: Record<string, unknown>): Promise<string> {
    const res = await this.http.request(GATEWAY, { method: 'POST', headers: HEADERS, body: JSON.stringify({ query, variables }) });
    if (!res.ok) throw await statusError(res, `Dirk gateway: HTTP ${res.status}`);
    return res.text();
  }
}

/** The Dirk productIds among the refs, without duplicates, in order. */
function productIds(refs: readonly ListingRef[] | undefined): number[] {
  const ids = (refs ?? []).filter((ref) => ref.store === 'dirk' && /^\d+$/.test(ref.storeListingId));
  return [...new Set(ids.map((ref) => Number(ref.storeListingId)))];
}
