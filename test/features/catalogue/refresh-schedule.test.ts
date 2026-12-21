import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../../src/db/database.ts';
import { refreshableStores } from '../../../src/features/catalogue/catalogue-refresh.ts';
import { StoreBlockedError } from '../../../src/price-sources/price-source.ts';
import { refreshesDue } from '../../../src/scheduler/weekly-refresh.ts';
import { aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// The schedule (test/scheduler/weekly-refresh.test.ts) over what the app has recorded.
describe('The Stores the schedule finds due', () => {
  const ah = new FakeConnector('ah').serveRange([aListing({ store: 'ah', name: 'Melk' })]);
  const jumbo = new FakeConnector('jumbo').serveRange([]);
  const vomar = new FakeConnector('vomar').serveRange([aListing({ store: 'vomar', name: 'Melk' })]);
  // No whole range: never refreshed.
  const dirk = new FakeConnector('dirk');
  const connectors = [ah, jumbo, dirk, vomar];

  it('are the empty ones at once, then on Friday all with Listings but one that blocked us', async () => {
    const db = openDatabase(':memory:');
    // Tuesday.
    const api = createTestApp({ db, connectors, now: '2026-12-08T09:00:00Z' });
    const due = (now: string) => refreshesDue(refreshableStores({ db, priceSources: api.priceSources }), {}, new Date(now), { healthCheckAt: '07:00', offersAt: '08:30', updateCheckAt: '07:30', refreshWeekday: 5, refreshAt: '03:00' });

    // A new install: Jumbo cannot be filled from nothing.
    expect(due('2026-12-08T09:00:00Z')).toEqual(['ah', 'vomar']);

    await api.refresh('vomar');
    ah.failWith = new StoreBlockedError('AH: HTTP 403');
    await api.refresh('ah');

    expect(due('2026-12-08T09:30:00Z')).toEqual([]);
    // Blocked: nothing is asked of AH but its health check.
    expect(due('2026-12-11T02:00:00Z')).toEqual(['vomar']);

    // Once its health check succeeds, AH waits for its next night.
    ah.failWith = undefined;
    api.clock.set('2026-12-09T09:00:00Z');
    await api.checkHealth();
    expect(due('2026-12-11T02:00:00Z')).toEqual(['ah', 'vomar']);
    api.clock.set('2026-12-11T02:00:00Z');
    await api.refresh('ah');
    expect(due('2026-12-11T02:30:00Z')).toEqual(['vomar']);
  });
});
