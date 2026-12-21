/**
 * When each Store's Catalogue refresh runs (#76): one night of the week, at the time of the
 * installation's timetable (#121). A missed run waits for the next night's start, whatever the day. A network failure is retried the same night, any
 * other failure waits for the next refresh night of the timetable, and a Store with no Listings is filled at once. Pure:
 * src/scheduler/run-scheduler.ts runs it beside the daily jobs, with the same record of runs.
 */
import { householdDay } from '../features/catalogue/price-history.ts';
import type { RefreshErrorKind } from '../features/catalogue/refresh-log.ts';
import type { StoreCode } from '../stores.ts';
import type { Timetable } from './timetable.ts';
import { type JobRuns, MAX_TRIES, RETRY_AFTER_MS } from './daily-jobs.ts';

/** What the schedule needs to know of one Store. */
export interface StoreRefreshState {
  store: StoreCode;
  /** The Catalogue has no Listing of this Store. */
  empty: boolean;
  /** The latest recorded refresh of the Store, by the schedule or by hand; `kind` is null when it succeeded. */
  lastAttempt: { at: string; kind: RefreshErrorKind | null } | null;
  /** When the Store was first asked for its range; a first fill's quick retries are of that day only. */
  firstAttemptAt?: string | null;
  /** When the Store was asked again after a while: it is refreshed once on the coming night (ADR-0014). */
  catchUpSince?: string | null;
}

/** A run not begun within an hour of its start has been missed, and waits for the next night; one begun goes on. */
const startBefore = (refreshAt: string): string => `${String(Number(refreshAt.slice(0, 2)) + 1).padStart(2, '0')}${refreshAt.slice(2)}`;
/** Retries end here: after it the day has begun. */
const NIGHT_ENDS = '06:00';
/** The Installation's refresh window (ADR-0010), where a Store that came back is caught up. */
const WINDOW_ENDS = '05:00';

/** The name a Store's runs are recorded under, beside the daily jobs'. */
export const refreshRunName = (store: StoreCode): string => `refresh-${store}`;

const timeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Amsterdam',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Amsterdam's "YYYY-MM-DD HH:MM" at the moment, which sorts in time order. */
const localTime = (at: Date): string => `${householdDay(at)} ${timeFormat.format(at)}`;

/** The night's start that began the week `now` is in, as `localTime` writes it. */
function weekStart(now: Date, { refreshWeekday, refreshAt }: Timetable): string {
  const today = Date.parse(`${householdDay(now)}T00:00:00Z`);
  let daysSince = (new Date(today).getUTCDay() - refreshWeekday + 7) % 7;
  if (daysSince === 0 && timeFormat.format(now) < refreshAt) daysSince = 7;
  return `${new Date(today - daysSince * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)} ${refreshAt}`;
}

const isNight = (at: Date, { refreshAt }: Timetable): boolean => {
  const time = timeFormat.format(at);
  return time >= refreshAt && time < NIGHT_ENDS;
};

/** The Stores to refresh at `now`, in the order given. */
export function refreshesDue(stores: readonly StoreRefreshState[], runs: JobRuns, now: Date, timetable: Timetable): StoreCode[] {
  return stores.filter((store) => isDue(store, runs[refreshRunName(store.store)], now, timetable)).map(({ store }) => store);
}

/**
 * One run: refreshes the Stores due when it begins, one after another. Before each turn it asks
 * again whether that Store is still due (another run may have refreshed it meanwhile), but as of
 * when the run began, so a run begun in time reaches every Store however long those before take.
 */
export async function runDueRefreshes(
  dueAt: (at: Date) => StoreCode[],
  began: Date,
  refresh: (store: StoreCode) => Promise<void>,
): Promise<void> {
  for (const store of dueAt(began)) {
    if (dueAt(began).includes(store)) await refresh(store);
  }
}

function isDue({ empty, lastAttempt, firstAttemptAt, catchUpSince }: StoreRefreshState, run: JobRuns[string] | undefined, now: Date, timetable: Timetable): boolean {
  const { refreshAt } = timetable;
  const today = householdDay(now);
  // However a run ended, or if it was cut off unrecorded: 20 minutes apart, 4 a day at most.
  if (run?.day === today && (run.tries >= MAX_TRIES || now.getTime() - Date.parse(run.lastTryAt) < RETRY_AFTER_MS)) return false;
  if (empty && !lastAttempt) return true;

  const time = timeFormat.format(now);
  const startsNow = time >= refreshAt && time < startBefore(refreshAt);
  // A Store asked again after a while: one refresh on the coming night, then its own night again.
  if (catchUpSince && (!lastAttempt || lastAttempt.at < catchUpSince)) return time < WINDOW_ENDS;
  // A first fill that got no answer: tried again at once, 3 times (the guard above spaces them), then once a night.
  if (empty && lastAttempt?.kind === 'network') {
    if (!firstAttemptAt || householdDay(new Date(firstAttemptAt)) === today) return true;
    const attemptedAt = new Date(lastAttempt.at);
    return startsNow && (householdDay(attemptedAt) !== today || !isNight(attemptedAt, timetable));
  }
  const attemptedAt = lastAttempt && new Date(lastAttempt.at);
  if (!attemptedAt || localTime(attemptedAt) < weekStart(now, timetable)) return startsNow;
  if (lastAttempt.kind !== 'network') return false;
  if (householdDay(attemptedAt) === today) return empty || isNight(now, timetable);
  // A try by hand, or a fill, in the daytime does not use up the week's run.
  return !isNight(attemptedAt, timetable) && startsNow;
}
