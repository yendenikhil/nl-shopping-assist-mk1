/**
 * The Jumbo Connector (ADR-0001, ADR-0005): Listings and Offers from the GraphQL API behind
 * www.jumbo.com. The Jumbo mobile API no longer exists, so this sends the website's own client
 * headers (ADR-0005 lists exactly which, and what we still refuse).
 *
 * - Search: `searchProducts(input)`, first page only.
 * - Listings and Offers for given refs: `product(sku)`, up to 20 aliased per request. One response
 *   carries both, so `fetchOffers` right after `fetchListings` for the same refs reuses it.
 * - Without refs it returns nothing: the app only refreshes Listings it already knows.
 * - Every request goes through PoliteHttp (one at a time, at least 1 s apart). A block or
 *   challenge (403, 429, a non-JSON body) fails the call; there is no retry and no workaround.
 */
import type { Connector, HealthStatus, ListingRef, SourceListing, SourceOffer } from '../price-source.ts';
import { PoliteHttp } from '../polite-http.ts';
import { JumboError, type JumboParsed, parseJumboProducts } from './jumbo-parser.ts';

const ENDPOINT = 'https://www.jumbo.com/api/graphql';
const BATCH_SIZE = 20;
/** A search that has always had results, for the health check. */
const HEALTH_CHECK_SEARCH = 'halfvolle melk';

/**
 * The only client identification sent besides content negotiation: the two Apollo headers the
 * Jumbo website's own search client sends (without them the server answers with an Apollo
 * CSRF-prevention error), and a User-Agent that names this app. See ADR-0005.
 */
export const JUMBO_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json',
  'apollographql-client-name': 'JUMBO_WEB-search',
  'apollographql-client-version': 'master',
  'user-agent': 'nl-shopping-assist/0.1 (personal household use)',
};

const PRODUCT_FIELDS = `sku title packSizeDisplay link
    price { price promoPrice }
    promotions { tags { text } start { date month year } end { date month year } }`;

const SEARCH_QUERY = `query SearchProducts($input: ProductSearchInput!) {
  searchProducts(input: $input) { products { ${PRODUCT_FIELDS} } }
}`;

export interface JumboConnectorOptions {
  http?: PoliteHttp;
}

export class JumboConnector implements Connector {
  readonly name = 'jumbo-connector';
  readonly store = 'jumbo' as const;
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

  async healthCheck(): Promise<HealthStatus> {
    try {
      const { listings } = await this.searchProducts(HEALTH_CHECK_SEARCH);
      return listings.length > 0 ? { ok: true } : { ok: false, error: 'Jumbo search returned no products' };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  }

  private searchProducts(searchTerms: string): Promise<JumboParsed> {
    return this.post(SEARCH_QUERY, { input: { searchType: 'keyword', searchTerms, offSet: 0 } });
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
      const parsed = await this.post(`query Products(${declarations}) {\n  ${fields}\n}`, variables);
      result.listings.push(...parsed.listings.filter((l) => wanted.has(l.storeListingId)));
      result.offers.push(...parsed.offers.filter((o) => wanted.has(o.listing.storeListingId)));
    }
    return result;
  }

  private async post(query: string, variables: Record<string, unknown>): Promise<JumboParsed> {
    const res = await this.http.request(ENDPOINT, {
      method: 'POST',
      headers: JUMBO_HEADERS,
      body: JSON.stringify({ query, variables }),
    });
    if (!res.ok) throw new JumboError(`Jumbo: HTTP ${res.status}`);
    const text = await res.text();
    try {
      return parseJumboProducts(text);
    } catch (error) {
      if (error instanceof SyntaxError) throw new JumboError('Jumbo: the answer was not JSON (a block or challenge page?)');
      throw error;
    }
  }
}

/** The Jumbo skus among the refs (`698702PAK`), without duplicates, in order. Hand-entered ids are not skus. */
function jumboSkus(refs: readonly ListingRef[] | undefined): string[] {
  const skus = (refs ?? []).filter((ref) => ref.store === 'jumbo' && /^\d+[A-Z]+$/.test(ref.storeListingId));
  return [...new Set(skus.map((ref) => ref.storeListingId))];
}
