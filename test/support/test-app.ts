/**
 * Seam 1 harness: the real app over a fresh in-memory SQLite database, with only the
 * external boundaries substituted (price sources and clock).
 */
import { createApp } from '../../src/app.ts';
import { FakeClock } from '../../src/clock.ts';
import type { AppDeps } from '../../src/deps.ts';
import { type Database, openDatabase } from '../../src/db/database.ts';
import {
  CatalogueRefreshError,
  NotRefreshableError,
  refreshCatalogue as refreshStore,
  RefreshRunningError,
} from '../../src/features/catalogue/catalogue-refresh.ts';
import { createMember } from '../../src/features/members/members.ts';
import { startSignIn } from '../../src/features/members/sign-ins.ts';
import { upsertListing } from '../../src/features/catalogue/listings.ts';
import { checkConnectorHealth } from '../../src/features/connector-status/health-check.ts';
import { fetchOffersDaily } from '../../src/features/offers/offer-fetch.ts';
import type { Connector, SourceListing } from '../../src/price-sources/price-source.ts';
import type { StoreCode } from '../../src/stores.ts';
import { FakeConnector } from './fake-price-source.ts';

export interface TestAppOptions {
  /** An existing database, e.g. one holding data from before a migration. A fresh one by default. */
  db?: Database;
  /** What the Stores' ranges hold for `refreshCatalogue()`, until changed through `range`. */
  listings?: SourceListing[];
  /**
   * Which Stores the Installation allows and the Household (default 1) chooses. By default every Store of
   * `connectors` or `listings` is both, so a test of something else need not set Stores up; `{ allowed: [], chosen: [] }` is a fresh install.
   */
  stores?: { allowed: StoreCode[]; chosen: StoreCode[] };
  /** The setup code of this start, for tests of the setup page. */
  setupCode?: string;
  /** Store Connectors, e.g. `new FakeConnector('ah', …)`. None by default. */
  connectors?: Connector[];
  /** The Household of the Member this app is signed in as (default: Household 1). Two apps over one `db` are two Households. */
  householdId?: number;
  /** The name of the Member this app is signed in as (default: "Member of Household <id>"). Two apps with two names over one `db` are two Members of one Household. */
  memberName?: string;
  /** Whether the app starts signed in as a Member of that Household (default: yes, unless `setupCode` is given: a fresh install has no Member). */
  signedIn?: boolean;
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
  const connectorStores = [...new Set([...priceSources.connectors.map((connector) => connector.store), ...range.listings.map((listing) => listing.store)])];
  const household = options.householdId ?? 1;
  const allow = (store: StoreCode) => db.prepare('INSERT OR IGNORE INTO allowed_stores (store) VALUES (?)').run(store);
  const choose = (store: StoreCode) => db.prepare('INSERT OR IGNORE INTO household_stores (household_id, store) VALUES (?, ?)').run(household, store);
  const { allowed, chosen } = options.stores ?? { allowed: connectorStores, chosen: connectorStores };
  for (const store of allowed) allow(store);
  // Without `stores`, the Household also uses every Store already allowed in an existing `db`.
  if (!options.stores) for (const { store } of db.prepare('SELECT store FROM allowed_stores').all() as Array<{ store: StoreCode }>) choose(store);
  for (const store of chosen) choose(store);
  const deps: AppDeps = {
    db,
    clock,
    priceSources,
    setupCode: options.setupCode,
    priceCheckTimeoutMs: options.priceCheckTimeoutMs,
    // Waiting moves the injected clock instead of taking real time.
    sleep: options.sleep ?? (async (ms) => clock.set(new Date(clock.now().getTime() + ms))),
  };
  const rawApp = createApp(deps);

  // The browser's cookie jar: starts with a sign-in as a Member of the Household, and keeps
  // whatever sign-in the app sets. Requests carry what a browser sends from the app's own page.
  let cookie: string | undefined;
  if (options.signedIn ?? options.setupCode === undefined) {
    const household = options.householdId ?? 1;
    const name = options.memberName ?? `Member of Household ${household}`;
    const existing = db.prepare('SELECT id FROM members WHERE name = ?').get(name);
    const member = existing ? Number(existing.id) : createMember(db, { household, name, passwordHash: 'not a password', owner: household === 1 && !options.memberName, now: clock.now() });
    cookie = `nlsa_session=${startSignIn(db, member, clock.now())}`;
  }
  const app = {
    async request(path: string, init: RequestInit = {}): Promise<Response> {
      const headers = new Headers(init.headers);
      if (cookie && !headers.has('cookie')) headers.set('cookie', cookie);
      if (!headers.has('sec-fetch-site')) headers.set('sec-fetch-site', 'same-origin');
      const res = await rawApp.request(path, { ...init, headers });
      const set = /nlsa_session=([^;]*)/.exec(res.headers.get('set-cookie') ?? '');
      if (set) cookie = set[1] ? `nlsa_session=${set[1]}` : undefined;
      return res;
    },
  };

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
    // Listings added to `range` since the app was made are at Stores the Household uses, unless `stores` says otherwise.
    if (!options.stores) {
      for (const { store } of range.listings) {
        allow(store);
        choose(store);
      }
    }
    for (const store of new Set(range.listings.map((listing) => listing.store))) {
      const listings = range.listings.filter((listing) => listing.store === store);
      // Jumbo's refresh only re-prices what the Catalogue has, so its Listings are put there first.
      if (store === 'jumbo') for (const listing of listings) upsertListing(db, listing, clock.now());
      const seeding = { db, clock, priceSources: { connectors: [new FakeConnector(store).serveRange(listings)] } };
      const res = await refresh(seeding, store);
      if (res.status !== 200) throw new Error(`Refresh of ${store}: ${JSON.stringify(res.body)}`);
    }
  }

  /**
   * The commands the web no longer runs (ADR-0010), as what they print: `{ status, body }` with the
   * status 200 for success, 409 for a refresh already running, 400 for a Store that cannot be
   * refreshed, 502 for one that failed (`kind` in the body).
   */
  async function refresh(on: Pick<AppDeps, 'db' | 'clock' | 'priceSources'>, store: string) {
    try {
      return { status: 200, body: await refreshStore(on, store) as unknown };
    } catch (error) {
      if (error instanceof RefreshRunningError) return { status: 409, body: { error: error.message } };
      if (error instanceof NotRefreshableError) return { status: 400, body: { error: error.message } };
      if (error instanceof CatalogueRefreshError) return { status: 502, body: { error: error.message, kind: error.kind } };
      throw error;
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
    /** The Catalogue refresh command for one Store. */
    refresh: (store: string) => refresh(deps, store),
    /** The Offer fetch command; `retry` is the scheduler's retry of the same day's failed fetch. */
    fetchOffers: async (options?: { retry?: boolean }) => ({ status: 200, body: JSON.parse(JSON.stringify(await fetchOffersDaily(deps, options))) }),
    /** The health check command. */
    checkHealth: async () => ({ status: 200, body: JSON.parse(JSON.stringify({ connectors: await checkConnectorHealth(deps) })) }),
    get: (path: string) => request('GET', path),
    post: (path: string, body?: unknown) => request('POST', path, body),
    put: (path: string, body?: unknown) => request('PUT', path, body),
    patch: (path: string, body?: unknown) => request('PATCH', path, body),
    delete: (path: string) => request('DELETE', path),
  };
}
