import { healthFailure } from '../../src/price-sources/price-source.ts';
import type { FakeClock } from '../../src/clock.ts';
import type { StoreCode } from '../../src/stores.ts';
import type {
  Connector,
  FolderOffer,
  HealthStatus,
  ListingRef,
  PriceSource,
  SourceListing,
  SourceOffer,
} from '../../src/price-sources/price-source.ts';

/**
 * In-memory price source fed fixed Listings and Offers. Mutate `listings`/`offers`
 * between calls to simulate a new day's data; set `failWith` to simulate a broken source.
 */
export class FakePriceSource implements PriceSource {
  readonly name = 'fake';
  listings: SourceListing[];
  offers: SourceOffer[];
  failWith: Error | undefined;

  constructor(listings: SourceListing[] = [], offers: SourceOffer[] = []) {
    this.listings = listings;
    this.offers = offers;
  }

  async search(query: string): Promise<SourceListing[]> {
    this.throwIfFailing();
    const q = query.toLowerCase();
    return this.listings.filter((l) => l.name.toLowerCase().includes(q));
  }

  async fetchListings(refs?: readonly ListingRef[]): Promise<SourceListing[]> {
    this.throwIfFailing();
    if (!refs) return [...this.listings];
    return this.listings.filter((l) =>
      refs.some((r) => r.store === l.store && r.storeListingId === l.storeListingId),
    );
  }

  async fetchOffers(refs?: readonly ListingRef[]): Promise<SourceOffer[]> {
    this.throwIfFailing();
    if (!refs) return [...this.offers];
    return this.offers.filter((o) =>
      refs.some((r) => r.store === o.listing.store && r.storeListingId === o.listing.storeListingId),
    );
  }

  async healthCheck(): Promise<HealthStatus> {
    return this.failWith ? healthFailure(this.failWith) : { ok: true };
  }

  private throwIfFailing(): void {
    if (this.failWith) throw this.failWith;
  }
}

/**
 * A fake Store Connector: a FakePriceSource for one Store that remembers which Listings it was
 * asked about (`requestedRefs`, one entry per fetchListings call), like a Store's server would see.
 */
export class FakeConnector extends FakePriceSource implements Connector {
  readonly store: StoreCode;
  readonly requestedRefs: ListingRef[][] = [];
  /** How many Listings it answers for in one batch; all at once unless set with `inBatchesOf`. */
  batchSize = Infinity;

  /** As the real Store's Connector declares it: Jumbo's range may not be crawled. */
  readonly knownListingsOnly: boolean;

  constructor(store: StoreCode, listings: SourceListing[] = [], offers: SourceOffer[] = []) {
    super(listings, offers);
    this.store = store;
    this.knownListingsOnly = store === 'jumbo';
  }

  /** The texts it was searched for, one entry per request the Store's server would see. */
  readonly searches: string[] = [];

  override async search(query: string): Promise<SourceListing[]> {
    this.searches.push(query);
    return super.search(query);
  }

  /** Declares the Connector's batch size, as a real Connector declares its Store's. */
  inBatchesOf(size: number): this {
    this.batchSize = size;
    return this;
  }

  /**
   * After answering `batches` batches the Connector stalls: every later batch takes an hour on
   * the clock before it answers, long past any Price check's time budget.
   */
  stallingAfter(batches: number, clock: FakeClock): this {
    this.stall = { after: batches, clock };
    return this;
  }

  private stall: { after: number; clock: FakeClock } | undefined;

  /** Every batch takes `seconds` on the clock before it answers, like a slow Store's server. */
  takingSecondsPerBatch(seconds: number, clock: FakeClock): this {
    this.slow = { seconds, clock };
    return this;
  }

  private slow: { seconds: number; clock: FakeClock } | undefined;

  /** After answering `batches` batches, every later one fails with `error` (a Store that starts blocking). */
  failingAfter(batches: number, error: Error): this {
    this.failure = { after: batches, error };
    return this;
  }

  private failure: { after: number; error: Error } | undefined;

  /** Set by `serveFolder`: a Connector without it has no Offer folder, like one that cannot read it. */
  fetchOfferFolder: (() => Promise<FolderOffer[]>) | undefined;
  /** Makes the Offer folder fetch fail while the rest of the Connector works. */
  folderFailWith: Error | undefined;

  /** Gives the Connector an Offer folder; assign `folder` between fetches to change it. */
  serveFolder(folder: FolderOffer[]): this {
    this.folder = folder;
    this.fetchOfferFolder = async () => {
      if (this.folderFailWith) throw this.folderFailWith;
      return [...this.folder];
    };
    return this;
  }

  folder: FolderOffer[] = [];

  /** Set by `serveRange`: a Connector without it cannot take part in a Catalogue refresh. */
  fetchRange: ((known: readonly ListingRef[]) => Promise<SourceListing[]>) | undefined;
  /** The Store's whole range, as `fetchRange` answers it; assign it to change the next refresh. */
  range: SourceListing[] = [];
  /** The known Listings each `fetchRange` call was given. */
  readonly knownRefs: ListingRef[][] = [];

  /** Gives the Connector a whole range to refresh from. `failWith` makes that fail too. */
  serveRange(range: SourceListing[]): this {
    this.range = range;
    this.fetchRange = async (known) => {
      this.knownRefs.push([...known]);
      if (this.failWith) throw this.failWith;
      return [...this.range];
    };
    return this;
  }

  override async fetchListings(refs?: readonly ListingRef[]): Promise<SourceListing[]> {
    this.requestedRefs.push([...(refs ?? [])]);
    if (this.failure && this.requestedRefs.length > this.failure.after) throw this.failure.error;
    if (this.stall && this.requestedRefs.length > this.stall.after) {
      const { clock } = this.stall;
      clock.set(new Date(clock.now().getTime() + 60 * 60 * 1000));
    }
    if (this.slow) {
      const { seconds, clock } = this.slow;
      clock.set(new Date(clock.now().getTime() + seconds * 1000));
    }
    return super.fetchListings(refs);
  }
}

/** Builds a SourceOffer for a Listing; defaults to the AH Bonus week of 2026-12-07..13. */
export function anOffer(
  listing: Pick<SourceListing, 'store' | 'storeListingId'>,
  overrides: Partial<SourceOffer> & Pick<SourceOffer, 'mechanism'>,
): SourceOffer {
  return {
    listing: { store: listing.store, storeListingId: listing.storeListingId },
    description: 'Bonus',
    validFrom: '2026-12-07',
    validUntil: '2026-12-13',
    loyaltyCard: listing.store === 'ah' ? 'bonuskaart' : null,
    ...overrides,
  };
}

/** Builds a FolderOffer (AH Bonus week 2026-12-07..13 by default): a product when `storeListingId` is given, else a group. */
export function aFolderOffer(overrides: Partial<FolderOffer> & Pick<FolderOffer, 'name'>): FolderOffer {
  const store = overrides.store ?? 'ah';
  return {
    store,
    url: overrides.storeListingId ? `https://example.test/${store}/${overrides.storeListingId}` : null,
    mechanism: { kind: 'straight_price', priceCents: 149 },
    description: 'voor 1.49',
    validFrom: '2026-12-07',
    validUntil: '2026-12-13',
    loyaltyCard: store === 'ah' ? 'bonuskaart' : null,
    ...overrides,
  };
}

/**
 * A Store's range once it no longer sells `gone`: each makes way for some other product, so that
 * the Store's answer is not a short one, which a Catalogue refresh refuses.
 */
export function dropping(range: readonly SourceListing[], ...gone: SourceListing[]): SourceListing[] {
  return range.map((listing) =>
    gone.includes(listing) ? aListing({ store: listing.store, name: `Iets anders ${listing.storeListingId}` }) : listing,
  );
}

/** Builds a SourceListing with sensible defaults, so tests only spell out what they care about. */
export function aListing(overrides: Partial<SourceListing> & Pick<SourceListing, 'name'>): SourceListing {
  const store = overrides.store ?? 'ah';
  const storeListingId = overrides.storeListingId ?? slug(overrides.name);
  return {
    store,
    storeListingId,
    priceCents: 199,
    sizeText: '',
    url: `https://example.test/${store}/${storeListingId}`,
    ...overrides,
  };
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}
