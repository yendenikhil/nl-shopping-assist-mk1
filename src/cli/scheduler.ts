/**
 * Runs the daily jobs (src/scheduler/daily-jobs.ts) and the weekly Catalogue refresh
 * (src/scheduler/weekly-refresh.ts) forever: the Docker `scheduler` service and the systemd
 * nl-shopping-assist-scheduler.service both run this (#49, #76). Checks once a minute; runs each
 * due job and Store refresh as its own CLI, one at a time, and keeps which ran in a file next to
 * the database (refreshes are also recorded in it), so a restart neither repeats nor loses a run.
 *   npm run scheduler
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { systemClock } from '../clock.ts';
import { config, productionDeps } from '../config.ts';
import { refreshableStores } from '../features/catalogue/catalogue-refresh.ts';
import { countListings } from '../features/catalogue/listings.ts';
import { DAILY_JOBS, type JobRuns, jobsDue, recordRun } from '../scheduler/daily-jobs.ts';
import { REFRESH_AT, refreshesDue, refreshRunName } from '../scheduler/weekly-refresh.ts';

const CHECK_EVERY_MS = 60 * 1000;
const stateFile = join(dirname(config.databasePath), 'scheduler.json');
mkdirSync(dirname(stateFile), { recursive: true });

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
    const child = spawn(process.execPath, args, { stdio: 'inherit' });
    child.on('error', (error) => {
      console.error(`${name}: could not start: ${error.message}`);
      resolve(false);
    });
    child.on('exit', (code) => resolve(code === 0));
  });
  console.log(`${name}: ${ok ? 'done' : 'failed'}`);
  return ok;
}

/**
 * The Stores whose Catalogue refresh is due, and whether this is a new install. The database is
 * opened (and migrated) as the server does.
 */
function lookAtCatalogue() {
  const deps = productionDeps();
  try {
    return {
      due: refreshesDue(refreshableStores(deps), readRuns(), deps.clock.now()),
      empty: countListings(deps.db) === 0,
    };
  } finally {
    deps.db.close();
  }
}

async function tick(): Promise<void> {
  // Emptiness is judged before the refreshes: on a new install the import still runs at once, after
  // them, and fills only what they could not (it skips a refreshed Store).
  const { due, empty } = lookAtCatalogue();
  for (const store of due) {
    const name = refreshRunName(store);
    // Recorded before it starts, so a run that is cut off is not started again at once.
    writeRuns(recordRun(readRuns(), name, systemClock.now(), false));
    const succeeded = await run(name, ['src/cli/refresh-catalogue.ts', store]);
    const runs = readRuns();
    writeRuns({ ...runs, [name]: { ...runs[name]!, succeeded } });
  }
  for (const job of jobsDue(readRuns(), systemClock.now(), { catalogueEmpty: empty })) {
    const succeeded = await run(job.name, [job.script]);
    writeRuns(recordRun(readRuns(), job.name, systemClock.now(), succeeded));
  }
}

const daily = DAILY_JOBS.map((job) => `${job.name} at ${job.at}`).join(', ');
console.log(`Scheduler: ${daily}, Catalogue refresh on Friday at ${REFRESH_AT} (Europe/Amsterdam)`);
for (;;) {
  await tick().catch((error: Error) => console.error(`Scheduler: ${error.message}`));
  await new Promise((resolve) => setTimeout(resolve, CHECK_EVERY_MS));
}
