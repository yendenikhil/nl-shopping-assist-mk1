import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../src/clock.ts';
import { type JobRuns, recordRun } from '../../src/scheduler/daily-jobs.ts';
import { refreshesDue as refreshesDueWith, refreshRunName, runDueRefreshes, type StoreRefreshState } from '../../src/scheduler/weekly-refresh.ts';
import type { Timetable } from '../../src/scheduler/timetable.ts';

// The weekly Catalogue refresh (#76): one night of the week, at the installation's own time (#121); here Friday 03:00 Amsterdam time unless a test says otherwise. Times here are written with
// Amsterdam's offset; 2026-12-11 is a Friday in winter time (UTC+1).

const timetable: Timetable = { healthCheckAt: '07:00', offersAt: '08:30', updateCheckAt: '07:30', refreshWeekday: 5, refreshAt: '03:00' };
const refreshesDue = (stores: readonly StoreRefreshState[], runs: JobRuns, now: Date, own: Timetable = timetable) =>
  refreshesDueWith(stores, runs, now, own);

/** A Store with Listings, last refreshed at `at` (the Friday before, unless given). */
const vomar = (overrides: Partial<StoreRefreshState> = {}): StoreRefreshState => ({
  store: 'vomar',
  empty: false,
  lastAttempt: { at: '2026-12-04T03:10:00+01:00', kind: null },
  ...overrides,
});

const due = (state: StoreRefreshState, now: string, runs: JobRuns = {}, own: Timetable = timetable) =>
  refreshesDue([state], runs, new Date(now), own).length === 1;

describe('Weekly Catalogue refresh', () => {
  it('starts on Friday at 03:00, Amsterdam time', () => {
    expect(due(vomar(), '2026-12-11T02:59:00+01:00')).toBe(false);
    expect(due(vomar(), '2026-12-11T03:00:00+01:00')).toBe(true);
    expect(due(vomar(), '2026-12-10T03:00:00+01:00')).toBe(false);
  });

  it('starts on the night and at the time of another installation\'s timetable, and can be retried before 06:00', () => {
    // Tuesday 00:20: the night starts after midnight, so the week begins a few minutes into Tuesday.
    const own: Timetable = { ...timetable, refreshWeekday: 2, refreshAt: '00:20' };
    const lastWeek = vomar({ lastAttempt: { at: '2026-12-01T00:30:00+01:00', kind: null } });

    expect(due(lastWeek, '2026-12-08T00:19:00+01:00', {}, own)).toBe(false);
    expect(due(lastWeek, '2026-12-08T00:20:00+01:00', {}, own)).toBe(true);
    expect(due(lastWeek, '2026-12-11T03:00:00+01:00', {}, own)).toBe(false);

    const networkFailed = vomar({ lastAttempt: { at: '2026-12-08T00:25:00+01:00', kind: 'network' } });
    const runs = recordRun({}, refreshRunName('vomar'), new Date('2026-12-08T00:25:00+01:00'), false);
    expect(due(networkFailed, '2026-12-08T00:45:00+01:00', runs, own)).toBe(true);
    expect(due(networkFailed, '2026-12-08T06:05:00+01:00', runs, own)).toBe(false);
  });

  it('misses a run not begun within an hour of the night\'s start, such as 04:40 for 03:30', () => {
    const own: Timetable = { ...timetable, refreshAt: '03:30' };

    expect(due(vomar(), '2026-12-11T04:29:00+01:00', {}, own)).toBe(true);
    expect(due(vomar(), '2026-12-11T04:30:00+01:00', {}, own)).toBe(false);
  });

  it.each([
    { around: 'the change to summer time', lastRun: '2027-03-19T02:10:00Z', before: '2027-03-26T01:59:00Z', at: '2027-03-26T02:00:00Z' },
    { around: 'the change to summer time', lastRun: '2027-03-26T02:10:00Z', before: '2027-04-02T00:59:00Z', at: '2027-04-02T01:00:00Z' },
    { around: 'the change to winter time', lastRun: '2027-10-22T01:10:00Z', before: '2027-10-29T00:59:00Z', at: '2027-10-29T01:00:00Z' },
    { around: 'the change to winter time', lastRun: '2027-10-29T01:10:00Z', before: '2027-11-05T01:59:00Z', at: '2027-11-05T02:00:00Z' },
  ])('starts at 03:00 Amsterdam time on either side of $around ($at)', ({ lastRun, before, at }) => {
    const store = vomar({ lastAttempt: { at: lastRun, kind: null } });

    expect(due(store, before)).toBe(false);
    expect(due(store, at)).toBe(true);
  });

  it('runs once a week', () => {
    const done = vomar({ lastAttempt: { at: '2026-12-11T03:10:00+01:00', kind: null } });

    expect(due(done, '2026-12-11T03:30:00+01:00')).toBe(false);
    expect(due(done, '2026-12-12T03:00:00+01:00')).toBe(false);
    expect(due(done, '2026-12-18T02:59:00+01:00')).toBe(false);
    expect(due(done, '2026-12-18T03:00:00+01:00')).toBe(true);
  });

  it('makes a missed run at the next 03:00, never when the machine comes back, and runs on Friday again', () => {
    // Off on Friday the 11th from before 03:00; on again that afternoon.
    expect(due(vomar(), '2026-12-11T04:00:00+01:00')).toBe(false);
    expect(due(vomar(), '2026-12-11T15:00:00+01:00')).toBe(false);
    expect(due(vomar(), '2026-12-12T02:59:00+01:00')).toBe(false);
    expect(due(vomar(), '2026-12-12T03:00:00+01:00')).toBe(true);

    const caughtUp = vomar({ lastAttempt: { at: '2026-12-12T03:10:00+01:00', kind: null } });
    expect(due(caughtUp, '2026-12-13T03:00:00+01:00')).toBe(false);
    expect(due(caughtUp, '2026-12-18T03:00:00+01:00')).toBe(true);
  });

  it('refreshes a Store never refreshed at the first 03:00', () => {
    expect(due(vomar({ lastAttempt: null }), '2026-12-08T14:00:00+01:00')).toBe(false);
    expect(due(vomar({ lastAttempt: null }), '2026-12-09T03:00:00+01:00')).toBe(true);
  });

  it.each(['blocked', 'other'] as const)('leaves a Store whose refresh failed (%s) alone until the next weekly run', (kind) => {
    const failed = vomar({ lastAttempt: { at: '2026-12-11T03:10:00+01:00', kind } });

    expect(due(failed, '2026-12-11T03:40:00+01:00')).toBe(false);
    expect(due(failed, '2026-12-12T03:00:00+01:00')).toBe(false);
    expect(due(failed, '2026-12-18T03:00:00+01:00')).toBe(true);
  });

  /** What the scheduler and the refresh leave behind after a try started at `time` that failed so. */
  const failedTry = (runs: JobRuns, time: string, kind: 'network' | 'blocked' = 'network') => ({
    runs: recordRun(runs, refreshRunName('vomar'), new Date(time), false),
    state: vomar({ lastAttempt: { at: time, kind } }),
  });

  it('tries a network failure again 20 minutes later, at most 3 times that night', () => {
    let { runs, state } = failedTry({}, '2026-12-11T03:00:00+01:00');
    expect(due(state, '2026-12-11T03:19:00+01:00', runs)).toBe(false);

    for (const retry of ['03:20', '03:40', '04:00']) {
      const time = `2026-12-11T${retry}:00+01:00`;
      expect(due(state, time, runs)).toBe(true);
      ({ runs, state } = failedTry(runs, time));
    }

    expect(due(state, '2026-12-11T04:20:00+01:00', runs)).toBe(false);
    expect(due(state, '2026-12-12T03:00:00+01:00', runs)).toBe(false);
    expect(due(state, '2026-12-18T03:00:00+01:00', runs)).toBe(true);
  });

  it('gives up retrying once the night is over', () => {
    const { runs, state } = failedTry({}, '2026-12-11T05:45:00+01:00');

    expect(due(state, '2026-12-11T06:05:00+01:00', runs)).toBe(false);
  });

  it('does not let a try made by hand during the day cancel a run still to be made', () => {
    const byHand = vomar({ lastAttempt: { at: '2026-12-11T14:00:00+01:00', kind: 'network' } });

    expect(due(byHand, '2026-12-11T14:30:00+01:00')).toBe(false);
    expect(due(byHand, '2026-12-12T03:00:00+01:00')).toBe(true);
  });

  const newStore = vomar({ empty: true, lastAttempt: null });

  it('fills a Store with no Listings at once, whatever the time', () => {
    expect(due(newStore, '2026-12-08T14:00:00+01:00')).toBe(true);
  });

  it('retries a fill that failed on the network 3 times, in the daytime too', () => {
    let runs = recordRun({}, refreshRunName('vomar'), new Date('2026-12-08T14:00:00+01:00'), false);
    const state = vomar({ empty: true, lastAttempt: { at: '2026-12-08T14:00:10+01:00', kind: 'network' } });

    for (const retry of ['14:20', '14:40', '15:00']) {
      const time = new Date(`2026-12-08T${retry}:00+01:00`);
      expect(due(state, time.toISOString(), runs)).toBe(true);
      runs = recordRun(runs, refreshRunName('vomar'), time, false);
    }
    expect(due(state, '2026-12-08T15:20:00+01:00', runs)).toBe(false);
  });

  it('leaves an empty Store that blocked us alone until the next weekly run', () => {
    const { runs } = failedTry({}, '2026-12-08T14:00:00+01:00', 'blocked');
    const state = vomar({ empty: true, lastAttempt: { at: '2026-12-08T14:00:10+01:00', kind: 'blocked' } });

    expect(due(state, '2026-12-08T15:00:00+01:00', runs)).toBe(false);
    expect(due(state, '2026-12-09T14:00:00+01:00', runs)).toBe(false);
    expect(due(state, '2026-12-11T03:00:00+01:00', runs)).toBe(true);
  });

  // A restart: the runs come from the file the scheduler keeps, the attempts from the database.
  it('makes a run again, 20 minutes on, when a restart cut it off before it was recorded', () => {
    const runs = recordRun({}, refreshRunName('vomar'), new Date('2026-12-11T03:00:00+01:00'), false);

    expect(due(vomar(), '2026-12-11T03:05:00+01:00', runs)).toBe(false);
    expect(due(vomar(), '2026-12-11T03:20:00+01:00', runs)).toBe(true);
    expect(due(vomar(), '2026-12-11T09:00:00+01:00', runs)).toBe(false);
    expect(due(vomar(), '2026-12-12T03:00:00+01:00', runs)).toBe(true);
  });

  it('starts a fill that never gets recorded at most 4 times a day', () => {
    let runs: JobRuns = {};
    for (const start of ['14:00', '14:20', '14:40', '15:00']) {
      runs = recordRun(runs, refreshRunName('vomar'), new Date(`2026-12-08T${start}:00+01:00`), false);
    }

    expect(due(newStore, '2026-12-08T18:00:00+01:00', runs)).toBe(false);
  });

  it('names every Store due, in the order given', () => {
    const stores = (['ah', 'jumbo', 'dirk'] as const).map((store) => vomar({ store }));

    expect(refreshesDue(stores, {}, new Date('2026-12-11T03:00:00+01:00'))).toEqual(['ah', 'jumbo', 'dirk']);
  });
});

describe('A run of the weekly Catalogue refresh', () => {
  /** The four Stores, one after another from Friday 03:00, each refresh taking 40 minutes. */
  async function aRun(meanwhile: (states: StoreRefreshState[]) => void = () => {}) {
    const clock = new FakeClock('2026-12-11T03:00:00+01:00');
    const states = (['ah', 'jumbo', 'dirk', 'vomar'] as const).map((store) => vomar({ store }));
    const refreshed: string[] = [];
    let runs: JobRuns = {};
    await runDueRefreshes(
      (at) => refreshesDue(states, runs, at),
      clock.now(),
      async (store) => {
        refreshed.push(store);
        runs = recordRun(runs, refreshRunName(store), clock.now(), true);
        states.find((state) => state.store === store)!.lastAttempt = { at: clock.now().toISOString(), kind: null };
        clock.set(new Date(clock.now().getTime() + 40 * 60 * 1000));
        meanwhile(states);
      },
    );
    return refreshed;
  }

  it('reaches every Store when it began in time, however long the ones before take', async () => {
    expect(await aRun()).toEqual(['ah', 'jumbo', 'dirk', 'vomar']);
  });

  it('leaves out a Store that was refreshed by hand meanwhile', async () => {
    const byHand = (states: StoreRefreshState[]) => {
      states[2]!.lastAttempt = { at: '2026-12-11T03:30:00+01:00', kind: null };
    };

    expect(await aRun(byHand)).toEqual(['ah', 'jumbo', 'vomar']);
  });
});
