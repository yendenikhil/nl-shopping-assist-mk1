import type {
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

  async fetchOffers(): Promise<SourceOffer[]> {
    this.throwIfFailing();
    return [...this.offers];
  }

  async healthCheck(): Promise<HealthStatus> {
    return this.failWith ? { ok: false, error: this.failWith.message } : { ok: true };
  }

  private throwIfFailing(): void {
    if (this.failWith) throw this.failWith;
  }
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
