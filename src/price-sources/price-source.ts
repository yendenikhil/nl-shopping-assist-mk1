/**
 * The price source interface. Every Store Connector implements it,
 * and the rest of the system depends only on this file, never on a concrete source.
 * It is also the test substitution point (see test/support/fake-price-source.ts).
 */
import type { StoreCode } from '../stores.ts';

/** A Listing as a price source reports it: one Store's product with that Store's current price. */
export interface SourceListing {
  store: StoreCode;
  /** The Store's own stable id for this Listing (e.g. AH `wi208300`, Jumbo `698702PAK`). Unique per Store. */
  storeListingId: string;
  name: string;
  /** Shelf price in euro cents. */
  priceCents: number;
  /** The size string exactly as the source gives it, e.g. `6 x 1,5 l`; may be empty. */
  sizeText: string;
  url: string;
  /** EAN barcode, when the source knows it. Used for Matching. */
  ean?: string;
}

/** Identifies one Listing at one Store. */
export interface ListingRef {
  store: StoreCode;
  storeListingId: string;
}

/**
 * How an Offer reduces the price, normalised so the Effective price maths never sees a Store's
 * own format. Each Connector maps its Store's promotions onto these four mechanisms:
 *   straight_price        one item costs `priceCents` (covers "voor 1.49", "25% korting", "€1 korting")
 *   n_plus_m_free         buy `buy`, get `free` more free ("1+1 gratis", "2+1 gratis")
 *   nth_item_percent_off  every `nth` item is `percentOff`% off ("2e halve prijs": nth 2, 50%)
 *   n_for_price           `count` items together cost `priceCents` ("2 voor 3.79")
 */
export type OfferMechanism =
  | { kind: 'straight_price'; priceCents: number }
  | { kind: 'n_plus_m_free'; buy: number; free: number }
  | { kind: 'nth_item_percent_off'; nth: number; percentOff: number }
  | { kind: 'n_for_price'; count: number; priceCents: number };

/** The loyalty card an Offer needs. The household carries it, so these Offers count (tagged). */
export type LoyaltyCard = 'bonuskaart';

/**
 * A temporary price reduction on a Listing (GLOSSARY: Offer). Personal and account-based offers
 * are never returned.
 */
export interface SourceOffer {
  listing: ListingRef;
  mechanism: OfferMechanism;
  /** The Store's own short text for it, shown to the shopper, e.g. `1+1 gratis`. */
  description: string;
  /** First and last day it runs (YYYY-MM-DD, Europe/Amsterdam, both inclusive). */
  validFrom: string;
  validUntil: string;
  loyaltyCard: LoyaltyCard | null;
}

/**
 * One Offer of a Store's Offer folder (GLOSSARY: Offer folder): what the Store runs this week,
 * whatever the household buys. It is about a Store's product (`storeListingId` is that Store's
 * Listing id, which the catalogue may or may not have) or, for a group Offer such as "Alle AH
 * Roomboter", about no single product (`storeListingId` absent: kept for browsing only).
 * Personal and online-only Offers are never returned.
 */
export interface FolderOffer {
  store: StoreCode;
  storeListingId?: string;
  /** The Store's name for the product, or for the group. */
  name: string;
  /** The Store's page for the product; null when it has none (a group). */
  url: string | null;
  /** Null when the Store's text cannot be turned into a mechanism (e.g. a percentage on a group with no price). */
  mechanism: OfferMechanism | null;
  description: string;
  validFrom: string;
  validUntil: string;
  loyaltyCard: LoyaltyCard | null;
}

/** `blocked` is set when the Store refused the request (a Block), as opposed to failing in any other way. */
export type HealthStatus = { ok: true } | { ok: false; error: string; blocked?: true };

/** The failed health check that an error is: a Block is told apart from any other failure. */
export function healthFailure(error: unknown): HealthStatus {
  const { message } = error as Error;
  return error instanceof StoreBlockedError ? { ok: false, error: message, blocked: true } : { ok: false, error: message };
}

export interface PriceSource {
  /** Short stable name, e.g. `ah-connector`. */
  readonly name: string;
  /** Free-text search for Listings at the Store(s) this source covers. */
  search(query: string): Promise<SourceListing[]>;
  /** Current Listings for the given refs. With no refs, a Connector may return none. */
  fetchListings(refs?: readonly ListingRef[]): Promise<SourceListing[]>;
  /**
   * Offers currently running for the given refs. With no refs, every Offer the source can list
   * on its own (a Store folder). AH can only look Offers up per Listing, so it returns none
   * without refs.
   */
  fetchOffers(refs?: readonly ListingRef[]): Promise<SourceOffer[]>;
  /** One cheap real request proving the source still works. */
  healthCheck(): Promise<HealthStatus>;
}

/** A Connector (GLOSSARY): the price source for one Store, with Offers. */
export interface Connector extends PriceSource {
  readonly store: StoreCode;
  /**
   * How many Listings a Price check asks the Connector about at once (AH 50, Dirk 50, Jumbo 20).
   * Each batch is written on its own, so a Store that runs out of time still keeps the batches it
   * answered.
   */
  readonly batchSize: number;
  /**
   * The Store's range may not be crawled (Jumbo, ADR-0006): `fetchRange` only re-prices the known
   * Listings, so there is nothing to refresh until the Catalogue has some.
   */
  readonly knownListingsOnly?: boolean;
  /**
   * The Store's whole Offer folder (this week's, and the next week's if published), national
   * Offers only. Absent on a Connector that cannot read one. Rejects when the Store cannot be
   * read, so the caller keeps the last folder.
   */
  fetchOfferFolder?(): Promise<FolderOffer[]>;
  /**
   * The Store's whole refreshable range, for the Catalogue refresh: every Listing the Store sells
   * now, with its current price. A Listing left out counts as no longer sold. `known` is every
   * Listing of this Store the catalogue has, for a Store whose range cannot be listed completely.
   * The answer is complete, or the call rejects: with a StoreBlockedError or a StoreNetworkError
   * where that is what happened. A product the Store still sells but gives no price for is not in
   * the answer: its id goes to `soldWithoutPrice`, so that it stays sold at its last price.
   * Absent on a Connector that cannot give its range.
   */
  fetchRange?(known: readonly ListingRef[], soldWithoutPrice?: (storeListingId: string) => void): Promise<SourceListing[]>;
}

/**
 * The Store refused us: a 403 or 429, a challenge or block page, or an answer that holds no data
 * where there is certainly some. Asking again soon would only be asking harder.
 */
export class StoreBlockedError extends Error {}

/** The Store could not be reached or could not answer (network, time-out, HTTP 5xx): worth retrying. */
export class StoreNetworkError extends Error {}

/** All price sources the app is wired with. Each Store Connector is added to `connectors`. */
export interface PriceSources {
  /** At most one per Store. The daily Offer fetch visits them in this order. */
  connectors: readonly Connector[];
}
