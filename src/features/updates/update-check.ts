/**
 * The daily update check (#140, ADR-0015): the Installation reads GitHub's latest release and
 * `notices.json` and keeps the last good answer of each. No account or token, and a User-Agent
 * without the version. A failure is logged and nothing else. The Owner can turn it off.
 */
import type { Database } from '../../db/database.ts';
import type { AppDeps } from '../../deps.ts';
import { VERSION } from '../../price-sources/user-agent.ts';
import type { StoreCode } from '../../stores.ts';
import { type Notices, parseNotices } from './notices.ts';

const RELEASE_URL = 'https://api.github.com/repos/yendenikhil/nl-shopping-assist-mk1/releases/latest';
const NOTICES_URL = 'https://raw.githubusercontent.com/yendenikhil/nl-shopping-assist-mk1/main/notices.json';
/** Without the version: GitHub sees an Installation's address, and nothing it need not (ADR-0015). */
const UPDATE_USER_AGENT = 'shopping-assist-nl';
const TIMEOUT_MS = 15_000;
const MAX_BODY_BYTES = 256 * 1024;

/** The part of `fetch` this uses; tests stand in for GitHub with it. */
export type UpdateFetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<Response>;

export const updateChecksOn = (db: Database): boolean => (db.prepare('SELECT enabled FROM update_check').get() as { enabled: number }).enabled === 1;

export function setUpdateChecks(db: Database, enabled: boolean): void {
  db.prepare('UPDATE update_check SET enabled = ?').run(enabled ? 1 : 0);
}

async function readJson(fetchFn: UpdateFetch, url: string, accept: string): Promise<unknown> {
  const res = await fetchFn(url, { headers: { 'User-Agent': UPDATE_USER_AGENT, Accept: accept }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`answered ${res.status}`);
  const text = await res.text();
  if (text.length > MAX_BODY_BYTES) throw new Error('answer too large');
  return JSON.parse(text) as unknown;
}

/**
 * Reads the latest release and the notices, and keeps what is good. Never throws: each failure is
 * passed to `log` and the earlier answer stays. Does nothing while the Owner has it turned off.
 */
export async function checkForUpdates(
  { db, clock }: Pick<AppDeps, 'db' | 'clock'>,
  fetchFn: UpdateFetch = fetch,
  log: (line: string) => void = (line) => console.error(line),
): Promise<void> {
  if (!updateChecksOn(db)) return;
  const now = clock.now().toISOString();

  try {
    const found = (await readJson(fetchFn, RELEASE_URL, 'application/vnd.github+json')) as { tag_name?: unknown; html_url?: unknown; prerelease?: unknown; draft?: unknown };
    if (typeof found.tag_name !== 'string' || typeof found.html_url !== 'string') throw new Error('not a release');
    // A pre-release never counts (the release workflow marks -rc tags so): the earlier answer stays.
    if (found.prerelease !== true && found.draft !== true) {
      db.prepare('UPDATE update_check SET latest_tag = ?, latest_url = ?, release_read_at = ?').run(found.tag_name, found.html_url, now);
    }
  } catch (error) {
    log(`Update check: the latest release could not be read: ${(error as Error).message}`);
  }

  try {
    const { notices, problems } = parseNotices(await readJson(fetchFn, NOTICES_URL, 'application/json'));
    if (!notices) throw new Error(problems.join('; '));
    for (const problem of problems) log(`Update check: notices.json: ${problem}`);
    db.prepare('UPDATE update_check SET notices = ?, notices_read_at = ?').run(JSON.stringify(notices), now);
    // A Store the notices withdraw is no longer allowed, now and for good: the row is gone, so lifting
    // the notice makes the Store allowable again but does not allow it (ADR-0015).
    for (const store of withdrawnStores(db)) db.prepare('DELETE FROM allowed_stores WHERE store = ?').run(store);
  } catch (error) {
    log(`Update check: notices.json could not be read: ${(error as Error).message}`);
  }
}

/** The notices last read, none until a good file has been. */
export function currentNotices(db: Database): Notices {
  const row = db.prepare('SELECT notices FROM update_check').get() as { notices: string | null };
  return row.notices ? (JSON.parse(row.notices) as Notices) : {};
}

/** The Stores a `withdrawn` notice names. They stay withdrawn when the check is turned off. */
export function withdrawnStores(db: Database): StoreCode[] {
  return Object.entries(currentNotices(db)).flatMap(([store, notice]) => (notice?.withdrawn ? [store as StoreCode] : []));
}

const parseVersion = (text: string): [number, number, number] | undefined => {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(text);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined;
};

export interface NewerRelease {
  version: string;
  url: string;
  /** A new major: the compose file pins the major, so updating is the Owner's step. */
  newMajor: boolean;
}

/** The stable release newer than the running version, if the last check found one. */
export function newerRelease(db: Database, running: string = VERSION): NewerRelease | undefined {
  const row = db.prepare('SELECT latest_tag, latest_url FROM update_check').get() as { latest_tag: string | null; latest_url: string | null };
  if (!row.latest_tag || !row.latest_url) return undefined;
  const latest = parseVersion(row.latest_tag);
  const current = parseVersion(running);
  if (!latest || !current) return undefined;
  const newer = latest[0] - current[0] || latest[1] - current[1] || latest[2] - current[2];
  if (newer <= 0) return undefined;
  const url = URL.canParse(row.latest_url) ? new URL(row.latest_url) : undefined;
  if (!url || url.protocol !== 'https:' || url.host !== 'github.com' || !url.pathname.startsWith('/yendenikhil/nl-shopping-assist-mk1/')) return undefined;
  return { version: latest.join('.'), url: row.latest_url, newMajor: latest[0] > current[0] };
}

/** Whether `version` (vX.Y.Z) is newer than the running one. */
export function isNewerThanRunning(version: string, running: string = VERSION): boolean {
  const fixed = parseVersion(version);
  const current = parseVersion(running);
  return !!fixed && !!current && (fixed[0] - current[0] || fixed[1] - current[1] || fixed[2] - current[2]) > 0;
}
