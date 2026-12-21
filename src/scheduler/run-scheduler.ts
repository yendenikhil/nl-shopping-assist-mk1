/**
 * Runs the daily jobs (daily-jobs.ts) and the weekly Catalogue refresh (weekly-refresh.ts) for as
 * long as the server runs (#118): src/server.ts starts it, so the one process that opens the
 * database first is the one that migrates it. Checks once a minute; runs each due job and Store
 * refresh as its own CLI process, one at a time, and keeps which ran in a file next to the
 * database (refreshes are also recorded in it), so a restart neither repeats nor loses a run.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { systemClock } from '../clock.ts';
import { config } from '../config.ts';
import type { AppDeps } from '../deps.ts';
import { refreshableStores } from '../features/catalogue/catalogue-refresh.ts';
import { ownerExists } from '../features/members/members.ts';
import { weeklyRefreshPaused } from '../features/connector-status/last-opened.ts';
import { dailyJobs, type JobRuns, jobCommand, jobsDue, recordRun, updateCheckJob } from './daily-jobs.ts';
import { refreshesDue, refreshRunName, runDueRefreshes } from './weekly-refresh.ts';
import { loadTimetable, type Timetable } from './timetable.ts';
import type { StoreCode } from '../stores.ts';

const CHECK_EVERY_MS = 60 * 1000;
const stateFile = join(dirname(config.databasePath), 'scheduler.json');
/** This installation's own times, drawn the first time and kept (#121). */
const timetableFile = join(dirname(config.databasePath), 'timetable.json');

function readRuns(): JobRuns {
  try {
    return JSON.parse(readFileSync(stateFile, 'utf8')) as JobRuns;
  } catch {
    return {};
  }
}

function writeRuns(runs: JobRuns): void {
  writeFileSync(stateFile, JSON.stringify(runs, null, 2));
}

/** Runs a CLI to its end; true when it exits with code 0. */
async function run(name: string, args: string[]): Promise<boolean> {
  console.log(`${name}: starting`);
  const ok = await new Promise<boolean>((resolve) => {
    const child = spawn(process.execPath, args, { stdio: 'inherit', env: { ...process.env, SCHEDULED_RUN: '1' } });
    child.on('error', (error) => {
      console.error(`${name}: could not start: ${error.message}`);
      resolve(false);
    });
    child.on('exit', (code) => resolve(code === 0));
  });
  console.log(`${name}: ${ok ? 'done' : 'failed'}`);
  return ok;
}

async function refresh(store: StoreCode): Promise<void> {
  const name = refreshRunName(store);
  // Recorded before it starts, so a run that is cut off is not started again at once.
  writeRuns(recordRun(readRuns(), name, systemClock.now(), false));
  const succeeded = await run(name, ['src/cli/refresh-catalogue.ts', store]);
  const runs = readRuns();
  writeRuns({ ...runs, [name]: { ...runs[name]!, succeeded } });
}

/** The update check has run since this start (it runs at start, once setup is done). */
let updateCheckedAtStart = false;

async function tick(deps: AppDeps, timetable: Timetable): Promise<void> {
  // The update check waits until setup is done (ADR-0015): at start, then once a day at its own time.
  const setUp = ownerExists(deps.db);
  if (setUp && !updateCheckedAtStart) {
    updateCheckedAtStart = true;
    const job = updateCheckJob(timetable);
    // Recorded as the day's run, so the daily job does not repeat it at once.
    writeRuns(recordRun(readRuns(), job.name, systemClock.now(), await run(job.name, [job.script])));
  }
  // Nobody has opened the app for 4 weeks: the refresh waits, the daily jobs go on.
  if (!weeklyRefreshPaused(deps)) {
    await runDueRefreshes((at) => refreshesDue(refreshableStores(deps), readRuns(), at, timetable), systemClock.now(), refresh);
  }
  for (const job of jobsDue(readRuns(), systemClock.now(), [...dailyJobs(timetable), ...(setUp ? [updateCheckJob(timetable)] : [])])) {
    const succeeded = await run(job.name, jobCommand(readRuns(), job, systemClock.now()));
    writeRuns(recordRun(readRuns(), job.name, systemClock.now(), succeeded));
  }
}

/** Starts the checks, one a minute; the first at once. Returns a function that stops them. */
export function startScheduler(deps: AppDeps): () => void {
  mkdirSync(dirname(stateFile), { recursive: true });
  const timetable = loadTimetable(timetableFile);
  const daily = [...dailyJobs(timetable), updateCheckJob(timetable)].map((job) => `${job.name} at ${job.at}`).join(', ');
  const weekday = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][timetable.refreshWeekday];
  console.log(`Scheduler: ${daily}, Catalogue refresh on ${weekday} at ${timetable.refreshAt} (Europe/Amsterdam)`);
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const loop = async (): Promise<void> => {
    await tick(deps, timetable).catch((error: Error) => console.error(`Scheduler: ${error.message}`));
    if (!stopped) timer = setTimeout(loop, CHECK_EVERY_MS);
  };
  void loop();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
