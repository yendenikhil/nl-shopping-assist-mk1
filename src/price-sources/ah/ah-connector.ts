/**
 * The AH Connector (ADR-0001): Listings and national Bonus Offers from the AH mobile API
 * (api.ah.nl), with an anonymous token, so national prices only and never personal Bonus.
 * Reference: gwillem/appie-go. Endpoints and fields are in the README ("AH Connector").
 *
 * - Listings and Offers for given refs: `product/search/v2/products?ids=…`, 50 ids per request.
 *   One response carries both the price and the Bonus, so `fetchOffers` right after
 *   `fetchListings` for the same refs reuses that response instead of asking again.
 * - Without refs `fetchOffers` returns nothing: the whole week's Bonus is `fetchOfferFolder`
 *   (`bonuspage/v3/metadata`, then each national `bonuspage/v2/section`).
 * - Every request goes through PoliteHttp (one at a time, at least 1 s apart).
 */
import type { Connector, FolderOffer, HealthStatus, ListingRef, SourceListing, SourceOffer } from '../price-source.ts';
import { PoliteHttp } from '../polite-http.ts';
import { type AhParsed, ahWebshopId, parseAhBonusSection, parseAhBonusSectionPaths, parseAhProducts } from './ah-parser.ts';

const API = 'https://api.ah.nl';
const BATCH_SIZE = 50;
/** A product that has been in the range for years, for the health check. */
const HEALTH_CHECK_PRODUCT_ID = 3834;

/** The headers the AH app sends (appie-go). */
const APP_HEADERS = {
  'user-agent': 'Appie/9.28 (iPhone17,3; iPhone; CPU OS 26_1 like Mac OS X)',
  'x-client-name': 'appie-ios',
  'x-client-version': '9.28',
  'x-application': 'AHWEBSHOP',
  accept: 'application/json',
  'content-type': 'application/json',
};

export class AhError extends Error {}

export interface AhConnectorOptions {
  http?: PoliteHttp;
}

export class AhConnector implements Connector {
  readonly name = 'ah-connector';
  readonly store = 'ah' as const;
  readonly batchSize = BATCH_SIZE;
  private readonly http: PoliteHttp;
  private token: string | undefined;
  /** The last products response, kept for the `fetchOffers` call that follows `fetchListings`. */
  private lastFetch: { key: string; parsed: AhParsed } | undefined;

  constructor(options: AhConnectorOptions = {}) {
    this.http = options.http ?? new PoliteHttp();
  }

  async search(query: string): Promise<SourceListing[]> {
    const q = query.trim();
    if (!q) return [];
    const params = new URLSearchParams({ query: q, page: '0', size: '30', sortOn: 'RELEVANCE' });
    const body = await this.get(`/mobile-services/product/search/v2?${params}`);
    return parseAhProducts(body, { skipSponsored: true }).listings;
  }

  async fetchListings(refs?: readonly ListingRef[]): Promise<SourceListing[]> {
    const ids = webshopIds(refs);
    if (ids.length === 0) return [];
    const parsed = await this.fetchProducts(ids);
    this.lastFetch = { key: ids.join(','), parsed };
    return parsed.listings;
  }

  async fetchOffers(refs?: readonly ListingRef[]): Promise<SourceOffer[]> {
    const ids = webshopIds(refs);
    if (ids.length === 0) return [];
    const reused = this.lastFetch?.key === ids.join(',') ? this.lastFetch.parsed : undefined;
    this.lastFetch = undefined;
    return (reused ?? (await this.fetchProducts(ids))).offers;
  }

  /**
   * The whole national Bonus (Offer folder): the metadata lists one section per category and
   * week, each section is fetched (one request at a time, PoliteHttp), and an Offer that several
   * sections list is kept once. Any failing request fails the whole fetch, so a half folder never
   * replaces the last good one.
   */
  async fetchOfferFolder(): Promise<FolderOffer[]> {
    const paths = parseAhBonusSectionPaths(await this.get('/mobile-services/bonuspage/v3/metadata'));
    const seen = new Set<string>();
    const folder: FolderOffer[] = [];
    for (const path of paths) {
      for (const offer of parseAhBonusSection(await this.get(`/mobile-services/${path}`))) {
        const key = `${offer.storeListingId ?? offer.name}|${offer.description}|${offer.validFrom}|${offer.validUntil}`;
        if (seen.has(key)) continue;
        seen.add(key);
        folder.push(offer);
      }
    }
    return folder;
  }

  async healthCheck(): Promise<HealthStatus> {
    try {
      this.token = undefined;
      const body = await this.get(`/mobile-services/product/search/v2/products?ids=${HEALTH_CHECK_PRODUCT_ID}`);
      const [product] = JSON.parse(body) as Array<{ priceBeforeBonus?: unknown }>;
      return typeof product?.priceBeforeBonus === 'number'
        ? { ok: true }
        : { ok: false, error: 'AH product has no priceBeforeBonus' };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  }

  /** Listings and Offers for these products, keeping only the ones asked for. */
  private async fetchProducts(ids: readonly number[]): Promise<AhParsed> {
    const wanted = new Set(ids.map((id) => `wi${id}`));
    const result: AhParsed = { listings: [], offers: [] };
    for (let i = 0; i < ids.length; i += BATCH_SIZE) {
      const params = new URLSearchParams();
      for (const id of ids.slice(i, i + BATCH_SIZE)) params.append('ids', String(id));
      params.append('sortOn', 'INPUT_PRODUCT_IDS');
      const parsed = parseAhProducts(await this.get(`/mobile-services/product/search/v2/products?${params}`));
      result.listings.push(...parsed.listings.filter((l) => wanted.has(l.storeListingId)));
      result.offers.push(...parsed.offers.filter((o) => wanted.has(o.listing.storeListingId)));
    }
    return result;
  }

  /** GET with the anonymous token; on 401 (expired, about 7 days) it gets a new one once. */
  private async get(path: string): Promise<string> {
    let res = await this.http.request(API + path, { headers: { ...APP_HEADERS, authorization: `Bearer ${await this.accessToken()}` } });
    if (res.status === 401) {
      this.token = undefined;
      res = await this.http.request(API + path, { headers: { ...APP_HEADERS, authorization: `Bearer ${await this.accessToken()}` } });
    }
    if (!res.ok) throw new AhError(`AH ${path.split('?')[0]}: HTTP ${res.status}`);
    return res.text();
  }

  private async accessToken(): Promise<string> {
    if (this.token) return this.token;
    const res = await this.http.request(`${API}/mobile-auth/v1/auth/token/anonymous`, {
      method: 'POST',
      headers: APP_HEADERS,
      body: JSON.stringify({ clientId: 'appie-ios' }),
    });
    if (!res.ok) throw new AhError(`AH anonymous token: HTTP ${res.status}`);
    const { access_token: token } = (await res.json()) as { access_token?: string };
    if (!token) throw new AhError('AH anonymous token: no access_token');
    this.token = token;
    return token;
  }
}

/** The AH webshopIds among the refs, without duplicates, in order. */
function webshopIds(refs: readonly ListingRef[] | undefined): number[] {
  const ids = (refs ?? []).flatMap((ref) => {
    const id = ref.store === 'ah' ? ahWebshopId(ref.storeListingId) : undefined;
    return id === undefined ? [] : [id];
  });
  return [...new Set(ids)];
}
