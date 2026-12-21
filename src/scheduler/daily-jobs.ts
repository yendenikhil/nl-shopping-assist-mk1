/**
 * The daily jobs and when they run (#49), at the times of the installation's timetable (#121). A run missed while the machine was off is caught up, and a failed Offer fetch is retried
 * every RETRY_AFTER_MS, at most MAX_TRIES a day. Pure: src/scheduler/run-scheduler.ts owns the clock, the
 * loop and the state file.
 */
import { householdDay } from '../features/catalogue/price-history.ts';
import type { Timetable } from './timetable.ts';

export interface DailyJob {
  name: string;
  /** Amsterdam time, HH:MM. */
  at: string;
  /** The CLI it runs, relative to the checkout. */
  script: string;
  /** A failed run is not retried the same day. */
  noRetry?: boolean;
  /** Added to the command when it is a retry of the same day's failed run: it asks only what failed. */
  retryArgs?: string[];
}

/** The daily jobs at this installation's own times (timetable.ts). */
export const dailyJobs = (timetable: Timetable): readonly DailyJob[] => [
  // Not retried: a Store that is down would be asked again and again. The Offer fetch and any live
  // refresh clear "Connector broken" once it answers.
  { name: 'health-check', at: timetable.healthCheckAt, script: 'src/cli/check-connectors.ts', noRetry: true },
  // A retry asks only the Stores that failed on the network (ADR-0010).
  { name: 'offers', at: timetable.offersAt, script: 'src/cli/fetch-offers.ts', retryArgs: ['--retry'] },
];

/**
 * The update check (#140): once a day at the timetable's time, not retried (a failure is only logged,
 * and the last answer kept). The scheduler adds it only once setup is done, and also runs it at start.
 */
export const updateCheckJob = (timetable: Timetable): DailyJob => ({ name: 'update-check', at: timetable.updateCheckAt, script: 'src/cli/check-updates.ts', noRetry: true });

export const RETRY_AFTER_MS = 20 * 60 * 1000;
/** The first run and 3 retries. */
export const MAX_TRIES = 4;

/** Each job's runs on its last day: kept in a file between restarts. */
export type JobRuns = Record<string, { day: string; tries: number; succeeded: boolean; lastTryAt: string }>;

const timeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Amsterdam',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** The jobs to run at `now`, in order. */
export function jobsDue(runs: JobRuns, now: Date, jobs: readonly DailyJob[]): DailyJob[] {
  const day = householdDay(now);
  const time = timeFormat.format(now);
  return jobs.filter((job) => {
    if (time < job.at) return false;
    const run = runs[job.name];
    if (!run || run.day !== day) return true;
    return !run.succeeded && !job.noRetry && run.tries < MAX_TRIES && now.getTime() - Date.parse(run.lastTryAt) >= RETRY_AFTER_MS;
  });
}

/** The command (script and arguments) for a run of `job` at `now`: a retry when it has been tried today. */
export function jobCommand(runs: JobRuns, job: DailyJob, now: Date): string[] {
  const tried = runs[job.name]?.day === householdDay(now);
  return [job.script, ...(tried ? (job.retryArgs ?? []) : [])];
}

/** `runs` with one more try of the job at `at`. */
export function recordRun(runs: JobRuns, name: string, at: Date, succeeded: boolean): JobRuns {
  const day = householdDay(at);
  const previous = runs[name]?.day === day ? runs[name] : undefined;
  return {
    ...runs,
    [name]: { day, tries: (previous?.tries ?? 0) + 1, succeeded, lastTryAt: at.toISOString() },
  };
}
