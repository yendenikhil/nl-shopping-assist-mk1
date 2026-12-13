/**
 * The Lidl Connector (ADR-0001, needs a Dutch IP: ADR-0003). Lidl sells no groceries online and
 * publishes no price list, so this is its weekly offers page and nothing more: Listings and Offers
 * exist only for the goods on that page. See the README ("Lidl Connector").
 *
 * One request fetches the whole page, so a refresh costs one request however many refs it has.
 * Lidl's robots.txt disallows its search, so `search` returns nothing and asks nothing.
 * Every request goes through PoliteHttp (one at a time, at least 1 s apart).
 */
import type { Connector, HealthStatus, ListingRef, SourceListing, SourceOffer } from '../price-source.ts';
import { PoliteHttp } from '../polite-http.ts';
import { STORE_OFFERS_PAGE } from '../../stores.ts';
import { type LidlParsed, parseLidlOffersPage } from './lidl-parser.ts';

/** `/c/aanbiedingen/a10008785` redirects here; asking here directly keeps it to one request. */
const OFFERS_PAGE = STORE_OFFERS_PAGE.lidl;

const HEADERS = { 'user-agent': 'nl-shopping-assist (personal, low-volume)', accept: 'text/html' };

export class LidlError extends Error {}

export interface LidlConnectorOptions {
  http?: PoliteHttp;
}

export class LidlConnector implements Connector {
  readonly name = 'lidl-connector';
  readonly store = 'lidl' as const;
  /** One offers page answers for every Listing: a single batch. */
  readonly batchSize = Infinity;
  private readonly http: PoliteHttp;
  /** The last page, kept for the `fetchOffers` call that follows `fetchListings`. */
  private lastFetch: { key: string; parsed: LidlParsed } | undefined;

  constructor(options: LidlConnectorOptions = {}) {
    this.http = options.http ?? new PoliteHttp();
  }

  async search(_query: string): Promise<SourceListing[]> {
    return [];
  }

  async fetchListings(refs?: readonly ListingRef[]): Promise<SourceListing[]> {
    const wanted = lidlIds(refs);
    if (wanted?.size === 0) return [];
    const parsed = await this.fetchPage();
    this.lastFetch = { key: cacheKey(wanted), parsed };
    return parsed.listings.filter((l) => !wanted || wanted.has(l.storeListingId));
  }

  async fetchOffers(refs?: readonly ListingRef[]): Promise<SourceOffer[]> {
    const wanted = lidlIds(refs);
    if (wanted?.size === 0) return [];
    const reused = this.lastFetch?.key === cacheKey(wanted) ? this.lastFetch.parsed : undefined;
    this.lastFetch = undefined;
    const { offers } = reused ?? (await this.fetchPage());
    return offers.filter((o) => !wanted || wanted.has(o.listing.storeListingId));
  }

  async healthCheck(): Promise<HealthStatus> {
    try {
      await this.fetchPage();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  }

  /** A page without product cards means the format changed: fail, rather than drop every Offer. */
  private async fetchPage(): Promise<LidlParsed> {
    const res = await this.http.request(OFFERS_PAGE, { headers: HEADERS });
    if (!res.ok) throw new LidlError(`Lidl offers page: HTTP ${res.status}`);
    const parsed = parseLidlOffersPage(await res.text());
    if (parsed.listings.length === 0) throw new LidlError('Lidl offers page: no product cards');
    return parsed;
  }
}

/** The Lidl ids among the refs; undefined when no refs were given, meaning everything. */
function lidlIds(refs: readonly ListingRef[] | undefined): Set<string> | undefined {
  return refs && new Set(refs.filter((ref) => ref.store === 'lidl').map((ref) => ref.storeListingId));
}

function cacheKey(ids: Set<string> | undefined): string {
  return ids ? [...ids].join(',') : '*';
}
