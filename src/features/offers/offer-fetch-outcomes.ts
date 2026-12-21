/**
 * The latest Offer fetch outcome per Store, kept so that a retry of the same day asks only the
 * Stores that failed on the network (ADR-0010). A block, or any other failure, is not retried.
 */
import type { Database } from '../../db/database.ts';
import type { FailureKind } from '../../price-sources/store-answers.ts';
import type { StoreCode } from '../../stores.ts';

/** `kind` is null when the Store was fetched without failing. */
export function recordOfferFetch(db: Database, store: StoreCode, day: string, kind: FailureKind | null): void {
  db.prepare(
    `INSERT INTO offer_fetches (store, day, error_kind) VALUES (?, ?, ?)
     ON CONFLICT (store) DO UPDATE SET day = excluded.day, error_kind = excluded.error_kind`,
  ).run(store, day, kind);
}

/** The Stores whose Offer fetch on `day` failed on the network. */
export function networkFailuresOn(db: Database, day: string): Set<StoreCode> {
  const rows = db.prepare(`SELECT store FROM offer_fetches WHERE day = ? AND error_kind = 'network'`).all(day) as Array<{ store: StoreCode }>;
  return new Set(rows.map((row) => row.store));
}
