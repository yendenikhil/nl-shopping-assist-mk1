/**
 * Seam 1 harness: the real app over a fresh in-memory SQLite database, with only the
 * external boundaries substituted (price sources and clock).
 */
import { createApp } from '../../src/app.ts';
import { FakeClock } from '../../src/clock.ts';
import { type Database, openDatabase } from '../../src/db/database.ts';
import type { Connector, PriceSource, SourceListing } from '../../src/price-sources/price-source.ts';
import { FakePriceSource } from './fake-price-source.ts';

export interface TestAppOptions {
  /** An existing database, e.g. one holding data from before a migration. A fresh one by default. */
  db?: Database;
  /** Listings the fake Baseline catalogue serves. Ignored when `baseline` is given. */
  listings?: SourceListing[];
  /** Substitute a different Baseline catalogue source, e.g. Checkjebon over a recording. */
  baseline?: PriceSource;
  /** Store Connectors, e.g. `new FakeConnector('ah', …)`. None by default. */
  connectors?: Connector[];
  /** Start time of the injected clock (ISO 8601). */
  now?: string;
  /** Shortens how long Validation waits for a Connector, to test one that hangs. */
  priceCheckTimeoutMs?: number;
}

export function createTestApp(options: TestAppOptions = {}) {
  const db = options.db ?? openDatabase(':memory:');
  const clock = new FakeClock(options.now ?? '2026-12-08T09:00:00Z');
  const fakeBaseline = new FakePriceSource(options.listings ?? []);
  const priceSources = { baseline: options.baseline ?? fakeBaseline, connectors: options.connectors ?? [] };
  const app = createApp({
    db,
    clock,
    priceSources,
    priceCheckTimeoutMs: options.priceCheckTimeoutMs,
    // Waiting moves the injected clock instead of taking real time.
    sleep: async (ms) => clock.set(new Date(clock.now().getTime() + ms)),
  });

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

  return {
    /** The app itself, for a request whose answer is not JSON (e.g. a route that does not exist). */
    app,
    clock,
    priceSources,
    /** The fake Baseline catalogue (only meaningful when `baseline` was not overridden). */
    baseline: fakeBaseline,
    get: (path: string) => request('GET', path),
    post: (path: string, body?: unknown) => request('POST', path, body),
    put: (path: string, body?: unknown) => request('PUT', path, body),
    patch: (path: string, body?: unknown) => request('PATCH', path, body),
    delete: (path: string) => request('DELETE', path),
  };
}
