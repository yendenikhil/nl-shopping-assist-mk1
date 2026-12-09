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
  /** What `datasetChangedAt` reports; an Error makes it reject. */
  fileChangedAt: string | Error | undefined;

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
    return this.failWith ? { ok: false, error: this.failWith.message } : { ok: true };
  }

  async datasetChangedAt(): Promise<string | undefined> {
    if (this.fileChangedAt instanceof Error) throw this.fileChangedAt;
    return this.fileChangedAt;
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

  constructor(store: StoreCode, listings: SourceListing[] = [], offers: SourceOffer[] = []) {
    super(listings, offers);
    this.store = store;
  }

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

  override async fetchListings(refs?: readonly ListingRef[]): Promise<SourceListing[]> {
    this.requestedRefs.push([...(refs ?? [])]);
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
