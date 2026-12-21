/**
 * The record of the Catalogue refreshes, per Store: every attempt, with what it brought or why it
 * failed. Apart from catalogue-refresh.ts so that "sold now" and the freshness status can read it
 * without an import cycle.
 */
import type { Database } from '../../db/database.ts';
import { STORE_CODES, type StoreCode } from '../../stores.ts';
import { isBlocked } from '../connector-status/store-blocks.ts';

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

/** What the Getting started card shows of a Store being filled for the first time (ADR-0014). */
export type FillState = 'filling' | 'ready' | 'no answer' | 'refused';

export function fillState(db: Database, store: StoreCode): FillState {
  if (lastSuccessfulRefresh(db, store)) return 'ready';
  const last = db.prepare('SELECT error_kind AS kind FROM catalogue_refreshes WHERE store = ? ORDER BY id DESC LIMIT 1').get(store) as
    | { kind: RefreshErrorKind }
    | undefined;
  if (last?.kind === 'blocked' || isBlocked(db, store)) return 'refused';
  return last ? 'no answer' : 'filling';
}

/** The day the Store was first asked for its range, if it ever was (ISO 8601). */
export function firstAttemptAt(db: Database, store: StoreCode): string | null {
  const row = db.prepare('SELECT MIN(attempted_at) AS at FROM catalogue_refreshes WHERE store = ?').get(store) as { at: string | null };
  return row.at;
}

/** When the Store was last asked again after a while, if its catch-up refresh has not happened since. */
export function catchUpSince(db: Database, store: StoreCode): string | null {
  const row = db.prepare('SELECT since FROM store_catch_ups WHERE store = ?').get(store) as { since: string } | undefined;
  return row?.since ?? null;
}

/**
 * About how long a Store's first fill takes, in minutes: its requests at the pace of one a second
 * or slower (how-it-works, Connectors) with room to spare. Jumbo is never filled.
 */
const EXPECTED_FILL_MINUTES: Partial<Record<StoreCode, number>> = { ah: 5, dirk: 5, vomar: 3 };

/** A Store is asked for the first time: the clock for its "minutes left" starts. */
export function recordFirstAsked(db: Database, store: StoreCode, at: Date): void {
  db.prepare('INSERT OR IGNORE INTO store_first_asked (store, at) VALUES (?, ?)').run(store, at.toISOString());
}

/**
 * About how many minutes a Store's first fill has left, at least 1 while it has not answered. A
 * Store asked before the app noted when has its whole expected time. Undefined for a Store that is
 * not filled (Jumbo) or is not filling.
 */
export function fillMinutesLeft(db: Database, store: StoreCode, now: Date): number | undefined {
  const expected = EXPECTED_FILL_MINUTES[store];
  if (expected === undefined || fillState(db, store) !== 'filling') return undefined;
  const row = db.prepare('SELECT at FROM store_first_asked WHERE store = ?').get(store) as { at: string } | undefined;
  const elapsed = row ? (now.getTime() - Date.parse(row.at)) / 60_000 : 0;
  return Math.max(1, Math.ceil(expected - elapsed));
}
