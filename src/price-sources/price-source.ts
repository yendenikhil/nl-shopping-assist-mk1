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
}

/** Identifies one Listing at one Store. */
export interface ListingRef {
  store: StoreCode;
  storeListingId: string;
}

/** A temporary price reduction on a Listing. The mechanism model is filled in by the Offers ticket. */
export interface SourceOffer {
  listing: ListingRef;
  description: string;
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
  /** Offers currently running. The Baseline catalogue has none. */
  fetchOffers(): Promise<SourceOffer[]>;
  /** One cheap real request proving the source still works. */
  healthCheck(): Promise<HealthStatus>;
}

/** All price sources the app is wired with. Later tickets add Connectors here. */
export interface PriceSources {
  baseline: PriceSource;
}
