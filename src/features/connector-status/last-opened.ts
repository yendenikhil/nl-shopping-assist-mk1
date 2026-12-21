/**
 * When someone last opened the app (ADR-0010). When nobody has for 4 weeks the Installation is
 * forgotten: the weekly Catalogue refresh pauses, while the daily health check and Offer fetch go
 * on. After someone opens the app the refresh waits for its usual night.
 */
import type { Database } from '../../db/database.ts';
import type { AppDeps } from '../../deps.ts';

const FORGOTTEN_AFTER_MS = 28 * 24 * 3_600_000;

/** Someone opened the app. */
export function recordOpened(db: Database, at: Date): void {
  db.prepare('UPDATE app_opened SET opened_at = ? WHERE id = 1').run(at.toISOString());
}

/** Nobody has opened the app for 4 weeks, so the weekly refresh does not run. */
export function weeklyRefreshPaused({ db, clock }: Pick<AppDeps, 'db' | 'clock'>): boolean {
  const row = db.prepare('SELECT opened_at FROM app_opened WHERE id = 1').get() as { opened_at: string } | undefined;
  return row !== undefined && clock.now().getTime() - Date.parse(row.opened_at) > FORGOTTEN_AFTER_MS;
}
