import { describe, expect, it } from 'vitest';
import { DAILY_JOBS, type JobRuns, jobsDue, recordRun } from '../../src/scheduler/daily-jobs.ts';

// The daily jobs (#49), one schedule for Docker and systemd: three jobs at fixed Amsterdam times, a
// missed run caught up, a failed import or Offer fetch retried every 20 minutes, 3 times, an empty catalogue filled at once.

const names = (jobs: readonly { name: string }[]) => jobs.map((job) => job.name);
// 2026-12-09 is winter time: Amsterdam is UTC+1.
const at = (amsterdam: string) => new Date(`2026-12-09T${amsterdam}:00+01:00`);

describe('Daily jobs', () => {
  it('runs the health check at 07:00, the import at 08:00 and the Offer fetch at 08:30, Amsterdam time', () => {
    expect(DAILY_JOBS.map((job) => [job.name, job.at])).toEqual([
      ['health-check', '07:00'],
      ['import', '08:00'],
      ['offers', '08:30'],
    ]);
    expect(names(jobsDue({}, at('06:59')))).toEqual([]);
    expect(names(jobsDue({}, at('07:00')))).toEqual(['health-check']);
    expect(names(jobsDue({}, at('08:31')))).toEqual(['health-check', 'import', 'offers']);
  });

  it('runs a job once a day', () => {
    const runs = recordRun({}, 'health-check', at('07:00'), true);

    expect(names(jobsDue(runs, at('07:30')))).toEqual([]);
    expect(names(jobsDue(runs, new Date('2026-12-10T07:00:00+01:00')))).toEqual(['health-check']);
  });

  it('catches up a run missed while the machine was off', () => {
    const runs = recordRun({}, 'import', new Date('2026-12-08T08:00:00+01:00'), true);

    expect(names(jobsDue(runs, at('13:00')))).toContain('import');
  });

  it('retries a failed import after 20 minutes, 3 times', () => {
    let runs: JobRuns = recordRun({}, 'import', at('08:00'), false);
    expect(names(jobsDue(runs, at('08:19')))).not.toContain('import');
    expect(names(jobsDue(runs, at('08:20')))).toContain('import');

    runs = recordRun(runs, 'import', at('08:20'), false);
    runs = recordRun(runs, 'import', at('08:40'), false);
    expect(names(jobsDue(runs, at('09:00')))).toContain('import');
    runs = recordRun(runs, 'import', at('09:00'), false);

    expect(names(jobsDue(runs, at('12:00')))).not.toContain('import');
  });

  it('does not retry a failed health check: a Store that is down is not asked again and again', () => {
    const runs = recordRun({}, 'health-check', at('07:00'), false);

    expect(names(jobsDue(runs, at('12:00')))).not.toContain('health-check');
  });

  it('imports an empty catalogue at once, whatever the time, and only once it succeeded', () => {
    expect(names(jobsDue({}, at('03:00'), { catalogueEmpty: true }))).toEqual(['import']);

    const failed = recordRun({}, 'import', at('03:00'), false);
    expect(names(jobsDue(failed, at('03:10'), { catalogueEmpty: true }))).toEqual([]);
    expect(names(jobsDue(failed, at('03:20'), { catalogueEmpty: true }))).toEqual(['import']);
  });

  it('follows Amsterdam time across the change to summer time', () => {
    // 2027-03-28 is summer time: Amsterdam is UTC+2, so 08:00 there is 06:00 UTC.
    expect(names(jobsDue({}, new Date('2027-03-28T05:59:00Z')))).toEqual(['health-check']);
    expect(names(jobsDue({}, new Date('2027-03-28T06:00:00Z')))).toEqual(['health-check', 'import']);
  });
});
