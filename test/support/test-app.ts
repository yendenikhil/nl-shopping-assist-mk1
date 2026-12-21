/**
 * Seam 1 harness: the real app over a fresh in-memory SQLite database, with only the
 * external boundaries substituted (price sources and clock).
 */
import { createApp } from '../../src/app.ts';
import { FakeClock } from '../../src/clock.ts';
import type { AppDeps } from '../../src/deps.ts';
import { type Database, openDatabase } from '../../src/db/database.ts';
import { upsertListing } from '../../src/features/catalogue/listings.ts';
import type { Connector, SourceListing } from '../../src/price-sources/price-source.ts';
import { FakeConnector } from './fake-price-source.ts';

export interface TestAppOptions {
  /** An existing database, e.g. one holding data from before a migration. A fresh one by default. */
  db?: Database;
  /** What the Stores' ranges hold for `refreshCatalogue()`, until changed through `range`. */
  listings?: SourceListing[];
  /** Store Connectors, e.g. `new FakeConnector('ah', …)`. None by default. */
  connectors?: Connector[];
  /** The Household this app serves (default: Household 1). Two apps over one `db` are two Households. */
  householdId?: number;
  /** Start time of the injected clock (ISO 8601). */
  now?: string;
  /** Shortens how long Validation waits for a Connector, to test one that hangs. */
  priceCheckTimeoutMs?: number;
  /** What the app does when it waits; by default the injected clock moves on. */
  sleep?: (ms: number) => Promise<void>;
}

export function createTestApp(options: TestAppOptions = {}) {
  const db = options.db ?? openDatabase(':memory:');
  const clock = new FakeClock(options.now ?? '2026-12-08T09:00:00Z');
  const range = { listings: [...(options.listings ?? [])] };
  const priceSources = { connectors: options.connectors ?? [] };
  const deps: AppDeps = {
    db,
    clock,
    priceSources,
    householdId: options.householdId,
    priceCheckTimeoutMs: options.priceCheckTimeoutMs,
    // Waiting moves the injected clock instead of taking real time.
    sleep: options.sleep ?? (async (ms) => clock.set(new Date(clock.now().getTime() + ms))),
  };
  const app = createApp(deps);

  async function request(method: string, path: string, body?: unknown) {
    const init: RequestInit = { method };
    if (body !== undefined) {
      init.body = JSON.stringify(body);
      init.headers = { 'content-type': 'application/json' };
    }
    const res = await app.request(path, init);
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : undefined };
  }

  /**
   * Gives the Catalogue its Listings the way it gets them: a Catalogue refresh of every Store that
   * `range` has Listings of, now. Each Store gets its own stand-in Connector, so the app's
   * `connectors` are not asked. Throws when a refresh is refused.
   */
  async function refreshCatalogue(): Promise<void> {
    for (const store of new Set(range.listings.map((listing) => listing.store))) {
      const listings = range.listings.filter((listing) => listing.store === store);
      // Jumbo's refresh only re-prices what the Catalogue has, so its Listings are put there first.
      if (store === 'jumbo') for (const listing of listings) upsertListing(db, listing, clock.now());
      const seeding = createApp({ db, clock, priceSources: { connectors: [new FakeConnector(store).serveRange(listings)] } });
      const res = await seeding.request(`/api/catalogue/refresh/${store}`, { method: 'POST' });
      if (res.status !== 200) throw new Error(`Refresh of ${store}: ${await res.text()}`);
    }
  }

  return {
    /** The app itself, for a request whose answer is not JSON (e.g. a route that does not exist). */
    app,
    /** What the app runs on, for what only a command does (e.g. refreshing every Store). */
    deps,
    clock,
    priceSources,
    /** The Listings the next `refreshCatalogue()` brings; assign or push to change it. */
    range,
    refreshCatalogue,
    get: (path: string) => request('GET', path),
    post: (path: string, body?: unknown) => request('POST', path, body),
    put: (path: string, body?: unknown) => request('PUT', path, body),
    patch: (path: string, body?: unknown) => request('PATCH', path, body),
    delete: (path: string) => request('DELETE', path),
  };
}
