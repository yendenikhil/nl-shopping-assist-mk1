/**
 * What the Installation has asked one Store (ADR-0010), kept in the database so that the server,
 * the scheduler's jobs and the commands, which are separate processes, share it. Before a request
 * goes out, `admit()` waits out the 1 s pace since the latest request to the Store by anyone, and
 * counts the request against the Store's 2,000 a day. Over the ceiling it throws, so nothing
 * more goes to that Store until the next day (Europe/Amsterdam).
 */
import type { Clock } from '../clock.ts';
import { type Database, transaction } from '../db/database.ts';
import { householdDay } from '../features/catalogue/price-history.ts';
import type { StoreCode } from '../stores.ts';
import { MIN_REQUEST_INTERVAL_MS } from './polite-http.ts';

/** The most requests the Installation makes to one Store in a day. Not a setting. */
export const DAILY_REQUEST_LIMIT = 2000;

/** The Installation has made its day's requests to the Store: the Store is left alone until tomorrow. */
export class StoreDailyLimitError extends Error {}

export interface RequestLedgerOptions {
  clock: Clock;
  sleep?: (ms: number) => Promise<void>;
}

export class RequestLedger {
  private readonly db: Database;
  private readonly store: StoreCode;
  private readonly options: RequestLedgerOptions;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(db: Database, store: StoreCode, options: RequestLedgerOptions) {
    this.db = db;
    this.store = store;
    this.options = options;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** Resolves when a request to the Store may start, and counts it. Throws `StoreDailyLimitError` over the ceiling. */
  async admit(): Promise<void> {
    for (;;) {
      const wait = this.tryAdmit();
      if (wait === 0) return;
      await this.sleep(wait);
    }
  }

  /** 0 when the request was counted and may start, otherwise the ms to wait first. */
  private tryAdmit(): number {
    return transaction(this.db, () => {
      const now = this.options.clock.now();
      const day = householdDay(now);
      const row = this.db.prepare('SELECT last_request_ms, day, requests FROM store_requests WHERE store = ?').get(this.store) as
        | { last_request_ms: number; day: string; requests: number }
        | undefined;
      const requests = row && row.day === day ? row.requests : 0;
      if (requests >= DAILY_REQUEST_LIMIT) {
        throw new StoreDailyLimitError(
          `The limit of ${DAILY_REQUEST_LIMIT.toLocaleString('en-US')} requests a day to ${this.store} is reached: no more requests to it until tomorrow`,
        );
      }
      const wait = row ? row.last_request_ms + MIN_REQUEST_INTERVAL_MS - now.getTime() : 0;
      if (wait > 0) return wait;
      this.db
        .prepare(
          `INSERT INTO store_requests (store, last_request_ms, day, requests) VALUES (?, ?, ?, ?)
           ON CONFLICT (store) DO UPDATE SET last_request_ms = excluded.last_request_ms, day = excluded.day, requests = excluded.requests`,
        )
        .run(this.store, now.getTime(), day, requests + 1);
      return 0;
    });
  }
}
