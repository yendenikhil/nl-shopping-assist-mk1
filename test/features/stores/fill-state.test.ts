import { describe, expect, it } from 'vitest';
import { refreshableStores } from '../../../src/features/catalogue/catalogue-refresh.ts';
import { StoreBlockedError, StoreNetworkError } from '../../../src/price-sources/price-source.ts';
import { type JobRuns, recordRun } from '../../../src/scheduler/daily-jobs.ts';
import { refreshesDue, refreshRunName, runDueRefreshes } from '../../../src/scheduler/weekly-refresh.ts';
import type { Timetable } from '../../../src/scheduler/timetable.ts';
import { aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// A Store that comes back, and a first fill that gets no answer (ADR-0014, #130).

const timetable: Timetable = { healthCheckAt: '07:00', offersAt: '08:30', updateCheckAt: '07:30', refreshWeekday: 5, refreshAt: '03:00' };
const melk = aListing({ store: 'vomar', storeListingId: '1', name: 'Melk' });
const vomar = () => new FakeConnector('vomar').serveRange([melk]);
const fillOf = async (api: ReturnType<typeof createTestApp>) =>
  (await api.get('/api/settings/stores')).body.stores.find((s: { code: string }) => s.code === 'vomar').fill;
const due = (api: ReturnType<typeof createTestApp>) => refreshesDue(refreshableStores(api.deps), {}, api.clock.now(), timetable);
const at = (api: ReturnType<typeof createTestApp>, iso: string) => api.clock.set(new Date(iso));

describe("A Store's state, for the Getting started card", () => {
  it('is filling until it answers, then ready', async () => {
    const api = createTestApp({ connectors: [vomar()], now: '2026-12-09T10:00:00Z' });
    expect(await fillOf(api)).toBe('filling');
    await api.refresh('vomar');
    expect(await fillOf(api)).toBe('ready');
  });

  it('is no answer when the Store could not be reached, and refused when it blocked us', async () => {
    const connector = vomar();
    const api = createTestApp({ connectors: [connector], now: '2026-12-09T10:00:00Z' });
    connector.failWith = new StoreNetworkError('Vomar: timeout');
    await api.refresh('vomar');
    expect(await fillOf(api)).toBe('no answer');

    connector.failWith = new StoreBlockedError('Vomar: HTTP 403');
    await api.refresh('vomar');
    expect(await fillOf(api)).toBe('refused');
  });

  it('is not given for a Store nobody asks', async () => {
    const api = createTestApp({ connectors: [vomar()], stores: { allowed: ['vomar'], chosen: [] } });
    expect(await fillOf(api)).toBeUndefined();
  });
});

describe('A Store that comes back', () => {
  const comesBackAfter = async (days: number) => {
    const api = createTestApp({ connectors: [vomar(), new FakeConnector('ah')], now: '2026-12-01T03:10:00+01:00' });
    await api.refresh('vomar');
    await api.patch('/api/settings/stores', { used: ['ah'] });
    at(api, new Date(Date.parse('2026-12-01T03:10:00+01:00') + days * 86_400_000).toISOString());
    await api.patch('/api/settings/stores', { used: ['ah', 'vomar'] });
    return api;
  };

  it('is not filled a second time', async () => {
    const api = await comesBackAfter(11);
    expect(refreshableStores(api.deps)).toEqual([expect.objectContaining({ store: 'vomar', empty: false })]);
  });

  it('is refreshed once on the coming night when its last refresh is over 8 days old, then keeps the Installation\'s night', async () => {
    const api = await comesBackAfter(11); // Saturday 2026-12-12, 03:10
    at(api, '2026-12-12T14:00:00+01:00');
    expect(due(api)).toEqual([]);
    at(api, '2026-12-13T00:30:00+01:00');
    expect(due(api)).toEqual(['vomar']);
    at(api, '2026-12-13T04:59:00+01:00');
    expect(due(api)).toEqual(['vomar']);

    at(api, '2026-12-13T01:00:00+01:00');
    await api.refresh('vomar');
    at(api, '2026-12-14T01:00:00+01:00');
    expect(due(api)).toEqual([]);
    at(api, '2026-12-18T03:00:00+01:00');
    expect(due(api)).toEqual(['vomar']);
  });

  it('waits for its own night when its last refresh is 8 days old or less', async () => {
    const api = await comesBackAfter(8);
    at(api, '2026-12-10T00:30:00+01:00');
    expect(due(api)).toEqual([]);
  });
});

describe('A first fill that gets no answer', () => {
  /** One scheduler tick at `iso`: runs what is due, recording the tries as the scheduler does. */
  const ticker = (api: ReturnType<typeof createTestApp>) => {
    let record: JobRuns = {};
    return async (iso: string) => {
      at(api, iso);
      const tried: string[] = [];
      await runDueRefreshes(
        (when) => refreshesDue(refreshableStores(api.deps), record, when, timetable),
        api.clock.now(),
        async (store) => {
          tried.push(store);
          record = recordRun(record, refreshRunName(store), api.clock.now(), false);
          await api.refresh(store);
        },
      );
      return tried;
    };
  };

  it('is tried 3 more times, 20 minutes apart, then once a night in the refresh window until it answers', async () => {
    const connector = vomar();
    connector.failWith = new StoreNetworkError('Vomar: timeout');
    const api = createTestApp({ connectors: [connector], now: '2026-12-09T10:00:00+01:00' });
    const tick = ticker(api);

    expect(await tick('2026-12-09T10:00:00+01:00')).toEqual(['vomar']);
    expect(await tick('2026-12-09T10:10:00+01:00')).toEqual([]);
    expect(await tick('2026-12-09T10:20:00+01:00')).toEqual(['vomar']);
    expect(await tick('2026-12-09T10:40:00+01:00')).toEqual(['vomar']);
    expect(await tick('2026-12-09T11:00:00+01:00')).toEqual(['vomar']);
    expect(await tick('2026-12-09T11:20:00+01:00')).toEqual([]);

    expect(await tick('2026-12-10T01:00:00+01:00')).toEqual([]);
    expect(await tick('2026-12-10T03:00:00+01:00')).toEqual(['vomar']);
    expect(await tick('2026-12-10T03:30:00+01:00')).toEqual([]);
    expect(await tick('2026-12-11T03:00:00+01:00')).toEqual(['vomar']);

    connector.failWith = undefined;
    expect(await tick('2026-12-12T03:00:00+01:00')).toEqual(['vomar']);
    expect(await fillOf(api)).toBe('ready');
    expect(await tick('2026-12-13T03:00:00+01:00')).toEqual([]);
  });
});
