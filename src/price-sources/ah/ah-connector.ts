/**
 * The AH Connector (ADR-0007): Listings and national Bonus Offers from the AH mobile API
 * (api.ah.nl), with an anonymous token, so national prices only and never personal Bonus.
 * Reference: gwillem/appie-go. Endpoints and fields are in how-it-works ("AH Connector").
 *
 * - Listings and Offers for given refs: `product/search/v2/products?ids=…`, 50 ids per request.
 *   One response carries both the price and the Bonus, so `fetchOffers` right after
 *   `fetchListings` for the same refs reuses that response instead of asking again.
 * - Without refs `fetchOffers` returns nothing: the whole week's Bonus is `fetchOfferFolder`
 *   (`bonuspage/v3/metadata`, then each national `bonuspage/v2/section`).
 * - Every request goes through PoliteHttp (one at a time, at least 1 s apart).
 */
import {
  type Connector,
  type FolderOffer,
  type HealthStatus,
  type ListingRef,
  type SourceListing,
  type SourceOffer,
  StoreBlockedError,
} from '../price-source.ts';
import { PoliteHttp } from '../polite-http.ts';
import { parseStoreJson, statusError } from '../store-answers.ts';
import {
  type AhParsed,
  ahWebshopId,
  parseAhBonusSection,
  parseAhBonusSectionPaths,
  parseAhCategoryPage,
  parseAhProducts,
  parseAhProductsById,
} from './ah-parser.ts';

const API = 'https://api.ah.nl';
const BATCH_SIZE = 50;
/** The most products AH gives on one page of a category listing (about 3 MB). */
const PAGE_SIZE = 1000;
/** AH answers 400 from the fourth such page of any listing: it gives 3000 products of one, no more. */
const MAX_PAGES = 3;
/** How long one request may take: a full category page is large for the Pi's connection. */
export const AH_TIMEOUT_MS = 30_000;
const TIMEOUT_MS = AH_TIMEOUT_MS;
/**
 * AH's top-level categories (taxonomy ids), on 19 December 2026. Listing one gives everything under
 * it. AH's API lists no category tree, so they are written down here.
 */
const TOP_CATEGORIES = [
  6401, // Groente, aardappelen
  20885, // Fruit, verse sappen
  1301, // Maaltijden, salades
  9344, // Vlees
  1651, // Vis
  20128, // Vegetarisch, vegan en plantaardig
  5481, // Vleeswaren
  1192, // Kaas
  1730, // Zuivel, eieren
  1355, // Bakkerij
  4246, // Glutenvrij
  20824, // Borrel, chips, snacks
  1796, // Pasta, rijst, wereldkeuken
  6409, // Soepen, sauzen, kruiden, olie
  20129, // Koek, snoep, chocolade
  6405, // Ontbijtgranen, beleg
  2457, // Tussendoortjes
  5881, // Diepvries
  1043, // Koffie, thee
  20130, // Frisdrank, sappen, water
  6406, // Bier, wijn, aperitieven
  1045, // Drogisterij
  11717, // Gezondheid en sport
  1165, // Huishouden
  18521, // Baby en kind
  18519, // Huisdier
  1057, // Koken, tafelen, vrije tijd
];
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
    this.http = options.http ?? new PoliteHttp({ timeoutMs: TIMEOUT_MS });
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
   * Every top-level category, all pages (a category over 3000 products from both ends of the price
   * order); then, by id, the known Listings no category returned,
   * because the categories are incomplete. Only the lookup by id shows that AH no longer sells one.
   * One AH sells but gives no price for is named to `soldWithoutPrice`.
   */
  async fetchRange(known: readonly ListingRef[], soldWithoutPrice: (storeListingId: string) => void = () => {}): Promise<SourceListing[]> {
    const range = new Map<string, SourceListing>();
    const unpriced = new Set<string>();
    /** Products a category reported, sold or not: they need no lookup by id. */
    const reported = new Set<number>();
    /** Reads one page of a category into the sets above; gives the number of pages AH says it has. */
    const read = async (category: number, sortOn: 'PRICELOWHIGH' | 'PRICEHIGHLOW', page: number): Promise<number> => {
      const params = new URLSearchParams({
        query: '',
        sortOn,
        taxonomyId: String(category),
        page: String(page),
        size: String(PAGE_SIZE),
      });
      const answer = parseAhCategoryPage(await this.get(`/mobile-services/product/search/v2?${params}`));
      // Every top-level category holds hundreds of products, so none at all is not a real answer.
      if (page === 0 && answer.webshopIds.length === 0) throw new StoreBlockedError(`AH: category ${category} holds no products`);
      for (const listing of answer.listings) range.set(listing.storeListingId, listing);
      for (const id of answer.webshopIds) reported.add(id);
      for (const id of answer.unpriced) unpriced.add(id);
      return answer.totalPages;
    };
    for (const category of TOP_CATEGORIES) {
      const totalPages = await read(category, 'PRICELOWHIGH', 0);
      for (let page = 1; page < Math.min(totalPages, MAX_PAGES); page++) await read(category, 'PRICELOWHIGH', page);
      // The rest of a longer category is read from the other end of the price order, with a page to
      // spare, so that products of one price on the boundary are not missed.
      const fromTheTop = totalPages > MAX_PAGES ? Math.min(totalPages - MAX_PAGES + 1, MAX_PAGES) : 0;
      for (let page = 0; page < fromTheTop; page++) await read(category, 'PRICEHIGHLOW', page);
    }
    const unreported = webshopIds(known).filter((id) => !reported.has(id));
    const byId = await this.fetchProducts(unreported);
    const listings = [...range.values(), ...byId.listings];
    const priced = new Set(listings.map((listing) => listing.storeListingId));
    for (const id of new Set([...unpriced, ...byId.unpriced])) if (!priced.has(id)) soldWithoutPrice(id);
    return listings;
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
    const result: AhParsed = { listings: [], offers: [], unpriced: [] };
    for (let i = 0; i < ids.length; i += BATCH_SIZE) {
      const params = new URLSearchParams();
      for (const id of ids.slice(i, i + BATCH_SIZE)) params.append('ids', String(id));
      params.append('sortOn', 'INPUT_PRODUCT_IDS');
      const parsed = parseAhProductsById(await this.get(`/mobile-services/product/search/v2/products?${params}`));
      result.listings.push(...parsed.listings.filter((l) => wanted.has(l.storeListingId)));
      result.offers.push(...parsed.offers.filter((o) => wanted.has(o.listing.storeListingId)));
      result.unpriced.push(...parsed.unpriced.filter((id) => wanted.has(id)));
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
    if (!res.ok) throw await statusError(res, `AH ${path.split('?')[0]}: HTTP ${res.status}`);
    return res.text();
  }

  private async accessToken(): Promise<string> {
    if (this.token) return this.token;
    const res = await this.http.request(`${API}/mobile-auth/v1/auth/token/anonymous`, {
      method: 'POST',
      headers: APP_HEADERS,
      body: JSON.stringify({ clientId: 'appie-ios' }),
    });
    if (!res.ok) throw await statusError(res, `AH anonymous token: HTTP ${res.status}`);
    const { access_token: token } = parseStoreJson(await res.text(), 'AH') as { access_token?: string };
    if (!token) throw new StoreBlockedError('AH anonymous token: no access_token');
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
