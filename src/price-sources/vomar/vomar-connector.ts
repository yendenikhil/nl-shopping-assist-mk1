/**
 * The Vomar Connector: Listings from the JSON API behind www.vomar.nl. Endpoints are in the
 * how-it-works ("Vomar Connector").
 *
 * - The whole range (`fetchRange`): the department list, then the products of each main group.
 * - Particular Listings: `/api/products/<article number>`, one request each, the data the product
 *   page shows. A 404 means Vomar does not sell it, and it is left out.
 * - Vomar gives no Offers, and the app needs no search of it.
 * - Every request goes through PoliteHttp (one at a time, at least 1 s apart). No key or cookie
 *   is needed, and the User-Agent names this app.
 */
import { healthFailure, type Connector, type HealthStatus, type ListingRef, type SourceListing, type SourceOffer } from '../price-source.ts';
import { PoliteHttp } from '../polite-http.ts';
import { statusError } from '../store-answers.ts';
import { parseVomarDepartments, parseVomarProduct, parseVomarProducts } from './vomar-parser.ts';
import { USER_AGENT } from '../user-agent.ts';

const API = 'https://www.vomar.nl/api';
/** A product that has been in the range for years (Brinta Havermout), for the health check. */
const HEALTH_CHECK_ARTICLE = '118213';

const HEADERS = {
  accept: 'application/json',
  'user-agent': USER_AGENT,
};

export interface VomarConnectorOptions {
  http?: PoliteHttp;
}

export class VomarConnector implements Connector {
  readonly name = 'vomar-connector';
  readonly store = 'vomar' as const;
  /** Each Listing is its own request, so each is written as it arrives. */
  readonly batchSize = 1;
  private readonly http: PoliteHttp;

  constructor(options: VomarConnectorOptions = {}) {
    this.http = options.http ?? new PoliteHttp();
  }

  async search(_query: string): Promise<SourceListing[]> {
    return [];
  }

  async fetchListings(refs?: readonly ListingRef[]): Promise<SourceListing[]> {
    const listings: SourceListing[] = [];
    for (const article of articleNumbers(refs)) {
      const listing = await this.fetchProduct(article);
      if (listing) listings.push(listing);
    }
    return listings;
  }

  async fetchOffers(_refs?: readonly ListingRef[]): Promise<SourceOffer[]> {
    return [];
  }

  async fetchRange(): Promise<SourceListing[]> {
    const listings: SourceListing[] = [];
    for (const { department, mainGroup } of parseVomarDepartments(await this.get('/departments'))) {
      listings.push(...parseVomarProducts(await this.get(`/products?department=${department}&mainGroup=${mainGroup}`)));
    }
    return listings;
  }

  async healthCheck(): Promise<HealthStatus> {
    try {
      const listing = await this.fetchProduct(HEALTH_CHECK_ARTICLE);
      return listing ? { ok: true } : { ok: false, error: 'Vomar gave no price for a known product' };
    } catch (error) {
      return healthFailure(error);
    }
  }

  /** The product, or null when Vomar does not have it or gives it no price. */
  private async fetchProduct(article: string): Promise<SourceListing | null> {
    const body = await this.get(`/products/${article}`, { missing: null });
    return body === null ? null : parseVomarProduct(body);
  }

  /** The body of a GET. With `missing`, a 404 gives that instead of failing. */
  private async get(path: string): Promise<string>;
  private async get(path: string, options: { missing: null }): Promise<string | null>;
  private async get(path: string, options?: { missing: null }): Promise<string | null> {
    const res = await this.http.request(API + path, { headers: HEADERS });
    if (res.status === 404 && options) return options.missing;
    if (!res.ok) throw await statusError(res, `Vomar /api${path.split('?')[0]}: HTTP ${res.status}`);
    return res.text();
  }
}

/** The article numbers among the refs, without duplicates, in order. */
function articleNumbers(refs: readonly ListingRef[] | undefined): string[] {
  const ours = (refs ?? []).filter((ref) => ref.store === 'vomar' && /^\d+$/.test(ref.storeListingId));
  return [...new Set(ours.map((ref) => ref.storeListingId))];
}
