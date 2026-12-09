/**
 * "Connector broken": the one status each Store's Connector has. A Store is broken from the first
 * failed request to its Connector until the next successful one. `refreshFromConnector` (daily
 * Offer fetch and live refresh) records both outcomes; the daily health check (#25) calls the
 * same two functions. Other features read the status through this module.
 */
import type { Database } from '../../db/database.ts';
import { STORE_CODES, type StoreCode } from '../../stores.ts';

export interface BrokenConnector {
  store: { code: StoreCode; name: string };
  /** When it first failed since it last worked (ISO 8601). */
  since: string;
  /** The latest failure, for the operator. */
  error: string;
}

/** Records a failed request: the Store stays broken `since` its first failure. */
export function markConnectorBroken(db: Database, store: StoreCode, error: string, at: Date): void {
  db.prepare(
    `INSERT INTO broken_connectors (store, broken_since, error) VALUES (?, ?, ?)
     ON CONFLICT (store) DO UPDATE SET error = excluded.error`,
  ).run(store, at.toISOString(), error);
}

/** Records a successful request: clears "Connector broken". */
export function markConnectorWorking(db: Database, store: StoreCode): void {
  db.prepare('DELETE FROM broken_connectors WHERE store = ?').run(store);
}

/** The Stores whose Connector is broken now, in Store order. */
export function brokenConnectors(db: Database): BrokenConnector[] {
  const rows = db
    .prepare('SELECT b.store, s.name, b.broken_since, b.error FROM broken_connectors b JOIN stores s ON s.code = b.store')
    .all() as unknown as Array<{ store: StoreCode; name: string; broken_since: string; error: string }>;
  return STORE_CODES.flatMap((code) => rows.filter((row) => row.store === code)).map((row) => ({
    store: { code: row.store, name: row.name },
    since: row.broken_since,
    error: row.error,
  }));
}
