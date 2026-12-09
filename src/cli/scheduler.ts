/**
 * Runs the daily jobs (src/scheduler/daily-jobs.ts) forever: the Docker `scheduler` service and the
 * systemd nl-shopping-assist-scheduler.service both run this (#49). Checks once a minute; runs each
 * due job as its own CLI, one at a time, and keeps which ran in a file next to the database, so a
 * restart neither repeats nor loses a day's run.
 *   npm run scheduler
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { systemClock } from '../clock.ts';
import { config } from '../config.ts';
import { openDatabase } from '../db/database.ts';
import { countListings } from '../features/catalogue/listings.ts';
import { DAILY_JOBS, type DailyJob, type JobRuns, jobsDue, recordRun } from '../scheduler/daily-jobs.ts';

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

function run(job: DailyJob): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [job.script], { stdio: 'inherit' });
    child.on('error', (error) => {
      console.error(`${job.name}: could not start: ${error.message}`);
      resolve(false);
    });
    child.on('exit', (code) => resolve(code === 0));
  });
}

/** A new install: nothing imported yet. The database is opened (and migrated) as the server does. */
function catalogueIsEmpty(): boolean {
  const db = openDatabase(config.databasePath);
  try {
    return countListings(db) === 0;
  } finally {
    db.close();
  }
}

async function tick(): Promise<void> {
  for (const job of jobsDue(readRuns(), systemClock.now(), { catalogueEmpty: catalogueIsEmpty() })) {
    console.log(`${job.name}: starting`);
    const ok = await run(job);
    console.log(`${job.name}: ${ok ? 'done' : 'failed'}`);
    writeFileSync(stateFile, JSON.stringify(recordRun(readRuns(), job.name, systemClock.now(), ok), null, 2));
  }
}

console.log(`Scheduler: ${DAILY_JOBS.map((job) => `${job.name} at ${job.at}`).join(', ')} (Europe/Amsterdam)`);
for (;;) {
  await tick().catch((error: Error) => console.error(`Scheduler: ${error.message}`));
  await new Promise((resolve) => setTimeout(resolve, CHECK_EVERY_MS));
}
