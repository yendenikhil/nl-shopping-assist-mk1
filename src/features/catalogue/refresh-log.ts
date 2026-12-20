/**
 * The record of the Catalogue refreshes, per Store: every attempt, with what it brought or why it
 * failed. Apart from catalogue-refresh.ts so that "sold now" and the freshness status can read it
 * without an import cycle.
 */
import type { Database } from '../../db/database.ts';
import { STORE_CODES, type StoreCode } from '../../stores.ts';

/** `blocked`: the Store refused us. `network`: worth retrying. `other`: anything else. */
export type RefreshErrorKind = 'blocked' | 'network' | 'other';

export interface SuccessfulRefresh {
  /** ISO 8601. */
  at: string;
  listings: number;
}

export function recordRefreshSuccess(db: Database, store: StoreCode, at: Date, listings: number): void {
  db.prepare('INSERT INTO catalogue_refreshes (store, attempted_at, listings) VALUES (?, ?, ?)').run(
    store,
    at.toISOString(),
    listings,
  );
}

export function recordRefreshFailure(db: Database, store: StoreCode, at: Date, kind: RefreshErrorKind, error: string): void {
  db.prepare('INSERT INTO catalogue_refreshes (store, attempted_at, error_kind, error) VALUES (?, ?, ?, ?)').run(
    store,
    at.toISOString(),
    kind,
    error,
  );
}

export interface StoreRefreshStatus {
  store: StoreCode;
  lastSuccess: SuccessfulRefresh | null;
  /** The latest attempt; `error` and `kind` are null when it succeeded. */
  lastAttempt: { at: string; error: string | null; kind: RefreshErrorKind | null } | null;
}

/** What is known about each Store's refreshes. */
export function refreshStatuses(db: Database): StoreRefreshStatus[] {
  const latestAttempt = db.prepare(
    'SELECT attempted_at AS at, error, error_kind AS kind FROM catalogue_refreshes WHERE store = ? ORDER BY id DESC LIMIT 1',
  );
  return STORE_CODES.map((store) => {
    const attempt = latestAttempt.get(store) as { at: string; error: string | null; kind: RefreshErrorKind | null } | undefined;
    return {
      store,
      lastSuccess: lastSuccessfulRefresh(db, store) ?? null,
      lastAttempt: attempt ? { at: attempt.at, error: attempt.error, kind: attempt.kind } : null,
    };
  });
}

/**
 * A mark of the attempts recorded so far, to tell them from later ones: an attempt is dated by when
 * it began, so its date does not say whether it was recorded before or after a given moment.
 */
export function attemptMark(db: Database): number {
  return Number(db.prepare('SELECT coalesce(MAX(id), 0) AS id FROM catalogue_refreshes').get()?.id);
}

/** Whether the Store had a successful refresh recorded at the mark. */
export function succeededBy(db: Database, store: StoreCode, mark: number): boolean {
  return db.prepare('SELECT 1 FROM catalogue_refreshes WHERE store = ? AND error IS NULL AND id <= ?').get(store, mark) !== undefined;
}

/** The Store's latest attempt recorded since the mark, if any: its Listing count, or why it failed. */
export function latestAttemptSince(db: Database, store: StoreCode, mark: number) {
  return db
    .prepare('SELECT listings, error, error_kind AS kind FROM catalogue_refreshes WHERE store = ? AND id > ? ORDER BY id DESC LIMIT 1')
    .get(store, mark) as { listings: number | null; error: string | null; kind: RefreshErrorKind | null } | undefined;
}

export function lastSuccessfulRefresh(db: Database, store: StoreCode): SuccessfulRefresh | undefined {
  const row = db
    .prepare('SELECT attempted_at, listings FROM catalogue_refreshes WHERE store = ? AND error IS NULL ORDER BY id DESC LIMIT 1')
    .get(store) as { attempted_at: string; listings: number } | undefined;
  return row && { at: row.attempted_at, listings: row.listings };
}
