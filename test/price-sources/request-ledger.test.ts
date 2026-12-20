import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../src/clock.ts';
import { openDatabase } from '../../src/db/database.ts';
import { PoliteHttp } from '../../src/price-sources/polite-http.ts';
import {
  DAILY_REQUEST_LIMIT,
  RequestLedger,
  StoreDailyLimitError,
} from '../../src/price-sources/request-ledger.ts';

// ADR-0010: the server, the scheduler's jobs and the commands (separate processes on one database)
// share the 1 s pace to a Store, and at most 2,000 requests per Store per day.
function setup() {
  const db = openDatabase(':memory:');
  const clock = new FakeClock('2026-12-08T09:00:00Z');
  const sleeps: number[] = [];
  const sleep = async (ms: number) => {
    sleeps.push(ms);
    clock.set(new Date(clock.now().getTime() + ms));
  };
  const ledger = (store: 'ah' | 'jumbo') => new RequestLedger(db, store, { clock, sleep });
  return { db, clock, sleeps, ledger };
}

describe('Request ledger', () => {
  it('makes a second process wait out the 1 s since the first one asked the Store', async () => {
    const { ledger, sleeps } = setup();
    await ledger('ah').admit();

    await ledger('ah').admit(); // another process's ledger, the same database

    expect(sleeps).toEqual([1000]);
  });

  it('does not make a different Store wait', async () => {
    const { ledger, sleeps } = setup();
    await ledger('ah').admit();
    await ledger('jumbo').admit();
    expect(sleeps).toEqual([]);
  });

  it('stops requests to a Store at 2,000 a day, and says so', async () => {
    const { ledger, clock } = setup();
    const ah = ledger('ah');
    for (let i = 0; i < DAILY_REQUEST_LIMIT; i++) await ah.admit();

    await expect(ah.admit()).rejects.toThrow(StoreDailyLimitError);
    await expect(ah.admit()).rejects.toThrow(/2,000 requests.*ah.*tomorrow/i);
    await expect(ledger('jumbo').admit()).resolves.toBeUndefined();
    expect(clock.now().toISOString()).toBeDefined();
  });

  it('asks again the next day (Europe/Amsterdam)', async () => {
    const { ledger, clock } = setup();
    const ah = ledger('ah');
    for (let i = 0; i < DAILY_REQUEST_LIMIT; i++) await ah.admit();

    clock.set('2026-12-08T22:59:00Z'); // still the 8th in Amsterdam
    await expect(ah.admit()).rejects.toThrow(StoreDailyLimitError);
    clock.set('2026-12-08T23:00:00Z'); // midnight in Amsterdam
    await expect(ah.admit()).resolves.toBeUndefined();
  });

  it('is what PoliteHttp asks before it sends: nothing goes out over the ceiling', async () => {
    const { ledger, clock, sleeps } = setup();
    let sent = 0;
    const http = new PoliteHttp({
      clock,
      sleep: async () => {},
      ledger: ledger('ah'),
      fetch: async () => {
        sent++;
        return new Response('ok');
      },
    });
    for (let i = 0; i < DAILY_REQUEST_LIMIT; i++) await http.request('https://example.test/');
    expect(sent).toBe(DAILY_REQUEST_LIMIT);

    await expect(http.request('https://example.test/')).rejects.toThrow(StoreDailyLimitError);
    expect(sent).toBe(DAILY_REQUEST_LIMIT);
    expect(sleeps.length).toBeGreaterThan(0);
  });
});
