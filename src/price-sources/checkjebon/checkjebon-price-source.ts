/**
 * The Baseline catalogue (ADR-0001) as a PriceSource: the daily Checkjebon dataset covering
 * every Store, with shelf prices but no Offers.
 */
import type { HealthStatus, ListingRef, PriceSource, SourceListing, SourceOffer } from '../price-source.ts';
import { parseCheckjebonDataset } from './checkjebon-parser.ts';

export const CHECKJEBON_DATASET_URL =
  'https://raw.githubusercontent.com/supermarkt/checkjebon/main/data/supermarkets.json';

const USER_AGENT = 'nl-shopping-assist (personal, low-volume)';

export interface CheckjebonOptions {
  /** Returns the raw dataset JSON. Defaults to one polite download of the live file. */
  download?: () => Promise<string>;
}

export class CheckjebonPriceSource implements PriceSource {
  readonly name = 'checkjebon';
  private readonly download: () => Promise<string>;
  /** The last dataset downloaded, reused by search and by fetches for specific Listings. */
  private latest: SourceListing[] | undefined;

  constructor(options: CheckjebonOptions = {}) {
    this.download = options.download ?? downloadLiveDataset;
  }

  async fetchListings(refs?: readonly ListingRef[]): Promise<SourceListing[]> {
    if (!refs) {
      this.latest = parseCheckjebonDataset(await this.download());
      return this.latest;
    }
    const all = await this.cachedListings();
    const wanted = new Set(refs.map((r) => `${r.store}/${r.storeListingId}`));
    return all.filter((l) => wanted.has(`${l.store}/${l.storeListingId}`));
  }

  async search(query: string): Promise<SourceListing[]> {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return (await this.cachedListings()).filter((l) => l.name.toLowerCase().includes(q));
  }

  async fetchOffers(): Promise<SourceOffer[]> {
    return [];
  }

  async healthCheck(): Promise<HealthStatus> {
    try {
      const res = await fetch(CHECKJEBON_DATASET_URL, { method: 'HEAD', headers: { 'user-agent': USER_AGENT } });
      return res.ok ? { ok: true } : { ok: false, error: `HTTP ${res.status}` };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  }

  private async cachedListings(): Promise<SourceListing[]> {
    return this.latest ?? (await this.fetchListings());
  }
}

async function downloadLiveDataset(): Promise<string> {
  const res = await fetch(CHECKJEBON_DATASET_URL, { headers: { 'user-agent': USER_AGENT } });
  if (!res.ok) throw new Error(`Checkjebon download failed: HTTP ${res.status}`);
  return res.text();
}
