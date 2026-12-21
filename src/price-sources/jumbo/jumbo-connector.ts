/**
 * The Jumbo Connector (ADR-0006, ADR-0007): Listings and Offers from the GraphQL API behind
 * www.jumbo.com. The Jumbo mobile API no longer exists. Like every Connector it names this app and
 * borrows no identity: a User-Agent and the Apollo client name and version of this app (ADR-0009).
 *
 * - Search: `searchProducts(input)`, first page only.
 * - Listings and Offers for given refs: `product(sku)`, up to 20 aliased per request. One response
 *   carries both, so `fetchOffers` right after `fetchListings` for the same refs reuses it.
 * - The Catalogue refresh (`fetchRange`): the known Listings, asked the same way. Jumbo's range
 *   may not be crawled (ADR-0006).
 * - Without refs it returns nothing: the app only refreshes Listings it already knows. The whole
 *   week's aanbiedingen are `fetchOfferFolder`: the one `promotions` query the aanbiedingen page
 *   itself is built from, with each promotion's skus. One request, no walk through categories.
 * - Every request goes through PoliteHttp (one at a time, at least 1 s apart). A block or
 *   challenge (403, 429, a non-JSON body, an answer without data) or any other failure ends the
 *   call at that request; there is no retry and no workaround.
 */
import { healthFailure, type Connector, type FolderOffer, type HealthStatus, type ListingRef, type SourceListing, type SourceOffer } from '../price-source.ts';
import { PoliteHttp } from '../polite-http.ts';
import { statusError } from '../store-answers.ts';
import { type JumboParsed, parseJumboFolder, parseJumboProducts } from './jumbo-parser.ts';
import { USER_AGENT, VERSION } from '../user-agent.ts';

const ENDPOINT = 'https://www.jumbo.com/api/graphql';
const BATCH_SIZE = 20;
/** A search that has always had results, for the health check. */
const HEALTH_CHECK_SEARCH = 'halfvolle melk';

/**
 * The only client identification sent besides content negotiation: the two Apollo headers that
 * name this app (without them the server answers with an Apollo CSRF-prevention error), and a User-Agent that names this app. See ADR-0006.
 */
export const JUMBO_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json',
  'apollographql-client-name': 'shopping-assist-nl',
  'apollographql-client-version': VERSION,
  'user-agent': USER_AGENT,
};

const PRODUCT_FIELDS = `sku title packSizeDisplay link
    price { price promoPrice }
    promotions { tags { text } start { date month year } end { date month year } }`;

const SEARCH_QUERY = `query SearchProducts($input: ProductSearchInput!) {
  searchProducts(input: $input) { products { ${PRODUCT_FIELDS} } }
}`;

/** The whole folder: every promotion (this week, next week, seasonal) with the skus it covers. */
const FOLDER_QUERY = `query OfferFolder {
  promotions {
    id title tags { text } group hidden active start { iso } end { iso } url
    products { sku title link }
  }
}`;

export interface JumboConnectorOptions {
  http?: PoliteHttp;
}

export class JumboConnector implements Connector {
  readonly name = 'jumbo-connector';
  readonly store = 'jumbo' as const;
  readonly batchSize = BATCH_SIZE;
  readonly knownListingsOnly = true;
  private readonly http: PoliteHttp;
  /** The last products response, kept for the `fetchOffers` call that follows `fetchListings`. */
  private lastFetch: { key: string; parsed: JumboParsed } | undefined;

  constructor(options: JumboConnectorOptions = {}) {
    this.http = options.http ?? new PoliteHttp();
  }

  async search(query: string): Promise<SourceListing[]> {
    const searchTerms = query.trim();
    if (!searchTerms) return [];
    return (await this.searchProducts(searchTerms)).listings;
  }

  async fetchListings(refs?: readonly ListingRef[]): Promise<SourceListing[]> {
    const skus = jumboSkus(refs);
    if (skus.length === 0) return [];
    const parsed = await this.fetchProducts(skus);
    this.lastFetch = { key: skus.join(','), parsed };
    return parsed.listings;
  }

  async fetchOffers(refs?: readonly ListingRef[]): Promise<SourceOffer[]> {
    const skus = jumboSkus(refs);
    if (skus.length === 0) return [];
    const reused = this.lastFetch?.key === skus.join(',') ? this.lastFetch.parsed : undefined;
    this.lastFetch = undefined;
    return (reused ?? (await this.fetchProducts(skus))).offers;
  }

  /** The known Listings, asked by sku: new Jumbo products do not come in this way. */
  async fetchRange(known: readonly ListingRef[]): Promise<SourceListing[]> {
    return (await this.fetchProducts(jumboSkus(known))).listings;
  }

  /** The whole week's aanbiedingen in one request. Rejects on a block or error, so the caller keeps the last folder. */
  async fetchOfferFolder(): Promise<FolderOffer[]> {
    return this.post(FOLDER_QUERY, {}, parseJumboFolder);
  }

  async healthCheck(): Promise<HealthStatus> {
    try {
      const { listings } = await this.searchProducts(HEALTH_CHECK_SEARCH);
      return listings.length > 0 ? { ok: true } : { ok: false, error: 'Jumbo search returned no products' };
    } catch (error) {
      return healthFailure(error);
    }
  }

  private searchProducts(searchTerms: string): Promise<JumboParsed> {
    return this.post(SEARCH_QUERY, { input: { searchType: 'keyword', searchTerms, offSet: 0 } }, parseJumboProducts);
  }

  /** Listings and Offers for these skus, keeping only the ones asked for. */
  private async fetchProducts(skus: readonly string[]): Promise<JumboParsed> {
    const wanted = new Set(skus);
    const result: JumboParsed = { listings: [], offers: [] };
    for (let i = 0; i < skus.length; i += BATCH_SIZE) {
      const batch = skus.slice(i, i + BATCH_SIZE);
      const declarations = batch.map((_, n) => `$s${n}: String!`).join(', ');
      const fields = batch.map((_, n) => `p${n}: product(sku: $s${n}) { ${PRODUCT_FIELDS} }`).join('\n  ');
      const variables = Object.fromEntries(batch.map((sku, n) => [`s${n}`, sku]));
      const parsed = await this.post(`query Products(${declarations}) {\n  ${fields}\n}`, variables, parseJumboProducts);
      result.listings.push(...parsed.listings.filter((l) => wanted.has(l.storeListingId)));
      result.offers.push(...parsed.offers.filter((o) => wanted.has(o.listing.storeListingId)));
    }
    return result;
  }

  /** One GraphQL request; `parse` reads the answer (products or the folder). */
  private async post<T>(query: string, variables: Record<string, unknown>, parse: (json: string) => T): Promise<T> {
    const res = await this.http.request(ENDPOINT, {
      method: 'POST',
      headers: JUMBO_HEADERS,
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) throw await statusError(res, `Jumbo: HTTP ${res.status}`);
    return parse(await res.text());
  }
}

/** The Jumbo skus among the refs (`698702PAK`), without duplicates, in order. */
function jumboSkus(refs: readonly ListingRef[] | undefined): string[] {
  const skus = (refs ?? []).filter((ref) => ref.store === 'jumbo' && /^\d+[A-Z]+$/.test(ref.storeListingId));
  return [...new Set(skus.map((ref) => ref.storeListingId))];
}
