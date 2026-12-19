/** When a price is too old to be trusted: it is still compared, but shown as stale. */

/** A price is stale when it is more than this many days old. */
const STALE_AFTER_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export function isOlderThanStaleLimit(at: string, now: Date): boolean {
  return now.getTime() - Date.parse(at) > STALE_AFTER_DAYS * DAY_MS;
}
