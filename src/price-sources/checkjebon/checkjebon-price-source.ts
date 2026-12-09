/**
 * The Baseline catalogue (ADR-0001) as a PriceSource: the daily Checkjebon dataset covering
 * every Store, with shelf prices but no Offers.
 */
import type { HealthStatus, ListingRef, PriceSource, SourceListing, SourceOffer } from '../price-source.ts';
import { parseCheckjebonDataset } from './checkjebon-parser.ts';

export const CHECKJEBON_DATASET_URL =
  'https://raw.githubusercontent.com/supermarkt/checkjebon/main/data/supermarkets.json';

/** The latest commit that changed the dataset file: its date is the dataset's date (#47). */
export const CHECKJEBON_DATASET_COMMITS_URL =
  'https://api.github.com/repos/supermarkt/checkjebon/commits?path=data/supermarkets.json&per_page=1';

const USER_AGENT = 'nl-shopping-assist (personal, low-volume)';

export interface CheckjebonOptions {
  /** Returns the raw dataset JSON. Defaults to one polite download of the live file. */
  download?: () => Promise<string>;
  /** GETs a JSON document. Defaults to one polite request; used for the dataset's date. */
  fetchJson?: (url: string) => Promise<unknown>;
}

export class CheckjebonPriceSource implements PriceSource {
  readonly name = 'checkjebon';
  private readonly download: () => Promise<string>;
  private readonly fetchJson: (url: string) => Promise<unknown>;
  /** The last dataset downloaded, reused by search and by fetches for specific Listings. */
  private latest: SourceListing[] | undefined;

  constructor(options: CheckjebonOptions = {}) {
    this.download = options.download ?? downloadLiveDataset;
    this.fetchJson = options.fetchJson ?? fetchLiveJson;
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

  /** The dataset file carries no date, so its date is that of the last commit that changed it. */
  async datasetChangedAt(): Promise<string | undefined> {
    const commits = await this.fetchJson(CHECKJEBON_DATASET_COMMITS_URL);
    const date = Array.isArray(commits) ? commits[0]?.commit?.committer?.date : undefined;
    return typeof date === 'string' ? date : undefined;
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

async function fetchLiveJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { 'user-agent': USER_AGENT, accept: 'application/vnd.github+json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.json();
}
