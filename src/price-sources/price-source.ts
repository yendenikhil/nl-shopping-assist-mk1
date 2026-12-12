/**
 * The price source interface. The Baseline catalogue and every Store Connector implement it,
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
  /** EAN barcode, when the source knows it (the Baseline catalogue never does). Used for Matching. */
  ean?: string;
  /**
   * Set by a source that describes goods less precisely than the catalogue does (Lidl): on a
   * Listing already known, keep its name, and its size when `sizeText` is empty.
   */
  keepsCatalogueDetails?: boolean;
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

/** The loyalty card an Offer needs. The household carries both, so these Offers count (tagged). */
export type LoyaltyCard = 'bonuskaart' | 'lidl_plus';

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

export type HealthStatus = { ok: true } | { ok: false; error: string };

export interface PriceSource {
  /** Short stable name, e.g. `checkjebon`, `ah-connector`. */
  readonly name: string;
  /** Free-text search for Listings at the Store(s) this source covers. */
  search(query: string): Promise<SourceListing[]>;
  /**
   * Current Listings for the given refs. With no refs, every Listing the source can provide
   * (the Baseline catalogue returns the whole dataset; a Connector may return none).
   */
  fetchListings(refs?: readonly ListingRef[]): Promise<SourceListing[]>;
  /**
   * Offers currently running for the given refs. With no refs, every Offer the source can list
   * on its own (a Store folder). The Baseline catalogue has none; AH can only look Offers up per
   * Listing, so it returns none without refs.
   */
  fetchOffers(refs?: readonly ListingRef[]): Promise<SourceOffer[]>;
  /** One cheap real request proving the source still works. */
  healthCheck(): Promise<HealthStatus>;
  /**
   * When the source's whole dataset last changed (ISO 8601), for a source that publishes one
   * dataset file (the Baseline catalogue, #47). May reject; the caller treats that as unknown.
   */
  datasetChangedAt?(): Promise<string | undefined>;
}

/** A Connector (GLOSSARY): the price source for one Store, with Offers. */
export interface Connector extends PriceSource {
  readonly store: StoreCode;
  /**
   * How many Listings a Price check asks the Connector about at once (AH 50, Dirk 50, Jumbo 20;
   * Lidl answers every Listing from one page, so Infinity). Each batch is written on its own, so
   * a Store that runs out of time still keeps the batches it answered.
   */
  readonly batchSize: number;
  /**
   * The Store's whole Offer folder (this week's, and the next week's if published), national
   * Offers only. Absent on a Connector that cannot read one. Rejects when the Store cannot be
   * read, so the caller keeps the last folder.
   */
  fetchOfferFolder?(): Promise<FolderOffer[]>;
}

/** All price sources the app is wired with. Each Store Connector is added to `connectors`. */
export interface PriceSources {
  baseline: PriceSource;
  /** At most one per Store. The daily Offer fetch visits them in this order. */
  connectors: readonly Connector[];
}
