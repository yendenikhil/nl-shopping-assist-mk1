import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Database, openDatabase } from '../../../src/db/database.ts';
import { refreshNeverRefreshed } from '../../../src/features/catalogue/catalogue-refresh.ts';
import { type SourceListing, StoreBlockedError } from '../../../src/price-sources/price-source.ts';
import { aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// The refresh an update runs once the new version is up (#81): every Store that has never had one.

type Store = 'ah' | 'jumbo' | 'dirk' | 'vomar';
const melk = (store: Store) => aListing({ store, storeListingId: '1', name: `Melk ${store}` });
const range = (store: Store) => new FakeConnector(store).serveRange([melk(store)]);

describe('The first refresh after an update', () => {
  it('refreshes each Store never refreshed, and does not repeat that when run again', async () => {
    const [ah, jumbo, vomar] = [range('ah'), range('jumbo'), range('vomar')];
    const api = createTestApp({ connectors: [ah, jumbo, vomar] });
    await api.refresh('ah');
    api.clock.advanceDays(1);

    const first = await refreshNeverRefreshed(api.deps);
    api.clock.advanceDays(1);
    // The Block lifts when the health check succeeds.
    console.log(JSON.stringify(await api.checkHealth()), api.deps.db.prepare('select * from store_blocks').all());
    const again = await refreshNeverRefreshed(api.deps);

    expect(first).toEqual([
      { store: 'ah', skipped: 'Already refreshed' },
      { store: 'jumbo', skipped: 'No Listings of "jumbo" to re-price yet' },
      { store: 'vomar', listings: 1, created: 1, updated: 0 },
    ]);
    expect(again).toEqual([
      { store: 'ah', skipped: 'Already refreshed' },
      { store: 'jumbo', skipped: 'No Listings of "jumbo" to re-price yet' },
      { store: 'vomar', skipped: 'Already refreshed' },
    ]);
    expect([ah.knownRefs.length, vomar.knownRefs.length]).toEqual([1, 1]);
  });

  it('names a Store that fails with its reason, goes on to the others, and tries it again when run again, once its health check succeeds', async () => {
    const ah = range('ah');
    const vomar = range('vomar');
    const api = createTestApp({ connectors: [ah, vomar] });
    ah.failWith = new StoreBlockedError('AH: HTTP 403');

    const first = await refreshNeverRefreshed(api.deps);
    ah.failWith = undefined;
    api.clock.advanceDays(1);
    // The Block lifts when the health check succeeds.
    await api.checkHealth();
    const again = await refreshNeverRefreshed(api.deps);

    expect(first).toEqual([
      { store: 'ah', error: 'AH: HTTP 403', kind: 'blocked' },
      { store: 'vomar', listings: 1, created: 1, updated: 0 },
    ]);
    expect(again).toEqual([
      { store: 'ah', listings: 1, created: 1, updated: 0 },
      { store: 'vomar', skipped: 'Already refreshed' },
    ]);
  });
});

describe('The first refresh while the scheduler fills a Store', () => {
  let dir: string;
  const open: Database[] = [];
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'first-refresh-'));
  });
  afterEach(() => {
    open.splice(0).forEach((db) => db.close());
    rmSync(dir, { recursive: true, force: true });
  });
  const connection = (): Database => {
    const db = openDatabase(join(dir, 'shopping.db'));
    open.push(db);
    return db;
  };

  /**
   * The scheduler is asking Vomar while the update runs; Vomar answers the scheduler, with a
   * Listing or a failure, when the update first waits.
   */
  async function updateDuringSchedulersRefresh(outcome: SourceListing[] | Error) {
    const schedulers = new FakeConnector('vomar');
    let answer!: () => void;
    let asked!: () => void;
    const isAsked = new Promise<void>((resolve) => (asked = resolve));
    const answered = new Promise<SourceListing[]>((resolve, reject) => {
      answer = () => (outcome instanceof Error ? reject(outcome) : resolve(outcome));
    });
    schedulers.fetchRange = () => {
      asked();
      return answered;
    };
    const updates = range('vomar');
    const scheduler = createTestApp({ db: connection(), connectors: [schedulers] });
    const update = createTestApp({ db: connection(), connectors: [updates], sleep: async () => answer() });

    const running = scheduler.refresh('vomar');
    await isAsked;
    const refreshes = await refreshNeverRefreshed(update.deps);
    await running;
    return { refreshes, askedByUpdate: updates.knownRefs.length };
  }

  it('waits for it and says how it went', async () => {
    expect(await updateDuringSchedulersRefresh([melk('vomar')])).toEqual({
      refreshes: [{ store: 'vomar', listings: 1, byAnotherRun: true }],
      askedByUpdate: 0,
    });
  });

  it('does not ask a Store again that has just blocked the scheduler', async () => {
    expect(await updateDuringSchedulersRefresh(new StoreBlockedError('Vomar: HTTP 403'))).toEqual({
      refreshes: [{ store: 'vomar', error: 'Vomar: HTTP 403', kind: 'blocked' }],
      askedByUpdate: 0,
    });
  });
});
