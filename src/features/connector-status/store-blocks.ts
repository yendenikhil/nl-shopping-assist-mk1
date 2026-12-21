/**
 * How the Installation holds back when a Store refuses it (ADR-0010). A Block stops every request
 * to that Store except one health check a day, the first at least 24 hours later; a successful
 * health check lifts it. After 14 days of failed health checks, or 3 blocked weekly Catalogue
 * refreshes in a row, the Block is lasting: the Store is no longer allowed, and stays so until the
 * Owner allows it again.
 */
import type { Database } from '../../db/database.ts';
import type { StoreCode } from '../../stores.ts';

export const HEALTH_CHECK_EVERY_MS = 24 * 3_600_000;
const LASTING_AFTER_MS = 14 * 24 * 3_600_000;
const LASTING_AFTER_BLOCKED_REFRESHES = 3;

interface Row {
  store: StoreCode;
  blocked_since: string | null;
  last_health_check_at: string | null;
  blocked_refreshes: number;
  lasting_since: string | null;
  lasting_reason: string | null;
}

const row = (db: Database, store: StoreCode): Row | undefined =>
  db.prepare('SELECT * FROM store_blocks WHERE store = ?').get(store) as Row | undefined;

/** The Store refused a request: it is blocked from now, unless it already was. */
export function recordBlock(db: Database, store: StoreCode, at: Date): void {
  db.prepare(
    `INSERT INTO store_blocks (store, blocked_since) VALUES (?, ?)
     ON CONFLICT (store) DO UPDATE SET blocked_since = coalesce(blocked_since, excluded.blocked_since)`,
  ).run(store, at.toISOString());
}

/** The Store is blocked now, and nothing is asked of it but the daily health check. */
export const isBlocked = (db: Database, store: StoreCode): boolean => row(db, store)?.blocked_since != null;

/** The Stores that are blocked. */
export const blockedStores = (db: Database): StoreCode[] =>
  (db.prepare('SELECT store FROM store_blocks WHERE blocked_since IS NOT NULL').all() as Array<{ store: StoreCode }>).map((r) => r.store);

/** A blocked Store's health check is due 24 hours after the Block began, or after the last check. */
export function healthCheckDue(db: Database, store: StoreCode, now: Date): boolean {
  const blocked = row(db, store);
  if (blocked?.blocked_since == null) return false;
  // To the minute: the scheduler's checks are a minute apart, so the same time tomorrow is due.
  const since = Math.floor(Date.parse(blocked.last_health_check_at ?? blocked.blocked_since) / 60_000) * 60_000;
  return now.getTime() >= since + HEALTH_CHECK_EVERY_MS;
}

/** The outcome of the health check made while blocked: a success lifts the Block. */
export function recordBlockedHealthCheck(db: Database, store: StoreCode, ok: boolean, now: Date): void {
  const blocked = row(db, store);
  if (blocked?.blocked_since == null) return;
  if (ok) {
    db.prepare('UPDATE store_blocks SET blocked_since = NULL, last_health_check_at = NULL WHERE store = ?').run(store);
  } else if (now.getTime() - Date.parse(blocked.blocked_since) >= LASTING_AFTER_MS) {
    makeLasting(db, store, now, 'Its health checks failed for 14 days after a Block');
  } else {
    db.prepare('UPDATE store_blocks SET last_health_check_at = ? WHERE store = ?').run(now.toISOString(), store);
  }
}

/** A weekly Catalogue refresh was blocked: a Block, and the third in a row is a lasting one. */
export function recordBlockedRefresh(db: Database, store: StoreCode, now: Date): void {
  recordBlock(db, store, now);
  db.prepare('UPDATE store_blocks SET blocked_refreshes = blocked_refreshes + 1 WHERE store = ?').run(store);
  if (row(db, store)!.blocked_refreshes >= LASTING_AFTER_BLOCKED_REFRESHES) {
    makeLasting(db, store, now, `${LASTING_AFTER_BLOCKED_REFRESHES} weekly refreshes in a row were blocked`);
  }
}

/** A Catalogue refresh succeeded: the blocked ones before it no longer count. */
export function recordRefreshNotBlocked(db: Database, store: StoreCode): void {
  db.prepare('UPDATE store_blocks SET blocked_refreshes = 0 WHERE store = ?').run(store);
}

/** The Store is no longer allowed, and the Households keep their choice of it for when it is again. */
function makeLasting(db: Database, store: StoreCode, now: Date, reason: string): void {
  db.prepare('DELETE FROM allowed_stores WHERE store = ?').run(store);
  db.prepare(
    `UPDATE store_blocks SET blocked_since = NULL, last_health_check_at = NULL, lasting_since = ?, lasting_reason = ? WHERE store = ?`,
  ).run(now.toISOString(), reason, store);
}

export interface LastingBlock {
  store: StoreCode;
  since: string;
  reason: string;
}

/** The Stores the Installation has stopped asking because of a lasting Block. */
export function lastingBlocks(db: Database): LastingBlock[] {
  return (db.prepare('SELECT store, lasting_since, lasting_reason FROM store_blocks WHERE lasting_since IS NOT NULL').all() as unknown as Row[]).map(
    (r) => ({ store: r.store, since: r.lasting_since!, reason: r.lasting_reason! }),
  );
}

/** The Owner allows the Store again: it starts afresh. */
export function clearLastingBlock(db: Database, store: StoreCode): void {
  db.prepare('DELETE FROM store_blocks WHERE store = ? AND lasting_since IS NOT NULL').run(store);
}

/** The Store is still refused after the Owner allowed it again: it stays off, with its old reason and no new checks. */
export function restoreLastingBlock(db: Database, block: LastingBlock): void {
  db.prepare('DELETE FROM allowed_stores WHERE store = ?').run(block.store);
  db.prepare(
    `INSERT INTO store_blocks (store, lasting_since, lasting_reason) VALUES (?, ?, ?)
     ON CONFLICT (store) DO UPDATE SET blocked_since = NULL, last_health_check_at = NULL, lasting_since = excluded.lasting_since, lasting_reason = excluded.lasting_reason`,
  ).run(block.store, block.since, block.reason);
}
