import { describe, expect, it } from 'vitest';
import { dailyJobs, updateCheckJob, type JobRuns, jobCommand, jobsDue as jobsDueWith, recordRun } from '../../src/scheduler/daily-jobs.ts';
import type { Timetable } from '../../src/scheduler/timetable.ts';

// The daily jobs (#49), at the installation's own times (#121): two jobs at Amsterdam times, a
// missed run caught up, a failed Offer fetch retried every 20 minutes, 3 times.

const timetable: Timetable = { healthCheckAt: '07:00', offersAt: '08:30', updateCheckAt: '07:30', refreshWeekday: 5, refreshAt: '03:00' };
const jobsDue = (runs: JobRuns, now: Date, own: Timetable = timetable) => jobsDueWith(runs, now, dailyJobs(own));
const names = (jobs: readonly { name: string }[]) => jobs.map((job) => job.name);
// 2026-12-09 is winter time: Amsterdam is UTC+1.
const at = (amsterdam: string) => new Date(`2026-12-09T${amsterdam}:00+01:00`);

describe('Daily jobs', () => {
  it('runs the health check and the Offer fetch at the timetable\'s times, Amsterdam time', () => {
    expect(dailyJobs(timetable).map((job) => [job.name, job.at])).toEqual([
      ['health-check', '07:00'],
      ['offers', '08:30'],
    ]);
    expect(names(jobsDue({}, at('06:59')))).toEqual([]);
    expect(names(jobsDue({}, at('07:00')))).toEqual(['health-check']);
    expect(names(jobsDue({}, at('08:31')))).toEqual(['health-check', 'offers']);
  });

  it('follows another installation\'s times', () => {
    const own: Timetable = { ...timetable, healthCheckAt: '06:12', offersAt: '08:47' };

    expect(names(jobsDue({}, at('06:11'), own))).toEqual([]);
    expect(names(jobsDue({}, at('06:12'), own))).toEqual(['health-check']);
    expect(names(jobsDue({}, at('08:46'), own))).toEqual(['health-check']);
    expect(names(jobsDue({}, at('08:47'), own))).toEqual(['health-check', 'offers']);
  });

  it('runs a job once a day', () => {
    const runs = recordRun({}, 'health-check', at('07:00'), true);

    expect(names(jobsDue(runs, at('07:30')))).toEqual([]);
    expect(names(jobsDue(runs, new Date('2026-12-10T07:00:00+01:00')))).toEqual(['health-check']);
  });

  it('catches up a run missed while the machine was off', () => {
    const runs = recordRun({}, 'offers', new Date('2026-12-08T08:30:00+01:00'), true);

    expect(names(jobsDue(runs, at('13:00')))).toContain('offers');
  });

  it('retries a failed Offer fetch after 20 minutes, 3 times', () => {
    let runs: JobRuns = recordRun({}, 'offers', at('08:30'), false);
    expect(names(jobsDue(runs, at('08:49')))).not.toContain('offers');
    expect(names(jobsDue(runs, at('08:50')))).toContain('offers');

    runs = recordRun(runs, 'offers', at('08:50'), false);
    runs = recordRun(runs, 'offers', at('09:10'), false);
    expect(names(jobsDue(runs, at('09:30')))).toContain('offers');
    runs = recordRun(runs, 'offers', at('09:30'), false);

    expect(names(jobsDue(runs, at('12:00')))).not.toContain('offers');
  });

  it('does not retry a failed health check: a Store that is down is not asked again and again', () => {
    const runs = recordRun({}, 'health-check', at('07:00'), false);

    expect(names(jobsDue(runs, at('12:00')))).not.toContain('health-check');
  });

  it('follows Amsterdam time across the change to summer time', () => {
    // 2027-03-28 is summer time: Amsterdam is UTC+2, so 08:30 there is 06:30 UTC.
    expect(names(jobsDue({}, new Date('2027-03-28T06:29:00Z')))).toEqual(['health-check']);
    expect(names(jobsDue({}, new Date('2027-03-28T06:30:00Z')))).toEqual(['health-check', 'offers']);
  });
});

describe('A daily job that is run again', () => {
  const offers = dailyJobs(timetable).find((job) => job.name === 'offers')!;

  it('is the plain command the first time, and the Offer fetch\'s retry the same day after', () => {
    expect(jobCommand({}, offers, at('08:30'))).toEqual(['src/cli/fetch-offers.ts']);

    const failed = recordRun({}, 'offers', at('08:30'), false);
    expect(jobCommand(failed, offers, at('08:51'))).toEqual(['src/cli/fetch-offers.ts', '--retry']);
    // Another day starts afresh.
    expect(jobCommand(failed, offers, new Date('2026-12-10T08:30:00+01:00'))).toEqual(['src/cli/fetch-offers.ts']);
  });

  it('is never a retry for a job that has no retry', () => {
    const health = dailyJobs(timetable).find((job) => job.name === 'health-check')!;
    expect(jobCommand(recordRun({}, 'health-check', at('07:00'), false), health, at('07:30'))).toEqual(['src/cli/check-connectors.ts']);
  });
});

describe('The update check job (#140)', () => {
  it('runs at the timetable\'s time, once a day, and is not retried when it fails', () => {
    const job = updateCheckJob(timetable);
    expect([job.name, job.at, job.script]).toEqual(['update-check', '07:30', 'src/cli/check-updates.ts']);
    expect(names(jobsDueWith({}, at('07:29'), [job]))).toEqual([]);
    expect(names(jobsDueWith({}, at('07:30'), [job]))).toEqual(['update-check']);
    const failed = recordRun({}, 'update-check', at('07:30'), false);
    expect(names(jobsDueWith(failed, at('08:59'), [job]))).toEqual([]);
  });
});
