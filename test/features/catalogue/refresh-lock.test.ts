import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Database, openDatabase } from '../../../src/db/database.ts';
import { refreshableStores, refreshAllCatalogues } from '../../../src/features/catalogue/catalogue-refresh.ts';
import type { SourceListing } from '../../../src/price-sources/price-source.ts';
import { aListing, FakeConnector } from '../../support/fake-price-source.ts';
import { createTestApp } from '../../support/test-app.ts';

// The scheduler and the update run in processes of their own, over one database file (#81): each
// app here has its own connection to it, as each process has.

let dir: string;
const open: Database[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'refresh-lock-'));
});
afterEach(() => {
  open.splice(0).forEach((db) => db.close());
  rmSync(dir, { recursive: true, force: true });
});

function connection(): Database {
  const db = openDatabase(join(dir, 'shopping.db'));
  open.push(db);
  return db;
}

const melk = (store: 'ah' | 'vomar') => aListing({ store, storeListingId: '1', name: `Melk ${store}` });

/** A Connector whose Store has not answered yet, until `answer()`. */
function waiting(store: 'ah' | 'vomar') {
  const connector = new FakeConnector(store);
  let answer!: () => void;
  let asked!: () => void;
  const isAsked = new Promise<void>((resolve) => (asked = resolve));
  const answered = new Promise<SourceListing[]>((resolve) => (answer = () => resolve([melk(store)])));
  connector.fetchRange = () => {
    asked();
    return answered;
  };
  return { connector, answer: () => answer(), isAsked };
}

describe('One refresh of a Store at a time', () => {
  it.each([
    { where: 'another process', same: false },
    { where: 'the same app', same: true },
  ])('does not ask a Store that $where is already refreshing', async ({ same }) => {
    const slow = waiting('vomar');
    const vomar = new FakeConnector('vomar').serveRange([melk('vomar')]);
    const first = createTestApp({ db: connection(), connectors: [slow.connector] });
    const second = same ? first : createTestApp({ db: connection(), connectors: [vomar] });

    const running = first.post('/api/catalogue/refresh/vomar');
    await slow.isAsked;
    const refused = await second.post('/api/catalogue/refresh/vomar');
    const all = await refreshAllCatalogues(second.deps);

    expect(refused).toEqual({ status: 409, body: { error: '"vomar" is already being refreshed' } });
    expect(all).toEqual([{ store: 'vomar', skipped: '"vomar" is already being refreshed' }]);
    expect(vomar.knownRefs).toEqual([]);
    // Not a failure of the Store.
    expect((await second.get('/api/connectors')).body.broken).toEqual([]);

    slow.answer();
    expect((await running).status).toBe(200);
    expect((await second.post('/api/catalogue/refresh/vomar')).status).toBe(200);
  });

  it('is not found due by the schedule, so that no try is spent on it', async () => {
    const slow = waiting('vomar');
    const update = createTestApp({ db: connection(), connectors: [slow.connector] });
    const schedulers = { db: connection(), priceSources: { connectors: [new FakeConnector('vomar').serveRange([])] } };
    const stores = () => refreshableStores(schedulers).map(({ store }) => store);

    const running = update.post('/api/catalogue/refresh/vomar');
    await slow.isAsked;
    expect(stores()).toEqual([]);

    slow.answer();
    await running;
    expect(stores()).toEqual(['vomar']);
  });

  it('refreshes another Store meanwhile', async () => {
    const slow = waiting('ah');
    const first = createTestApp({ db: connection(), connectors: [slow.connector] });
    const second = createTestApp({ db: connection(), connectors: [new FakeConnector('vomar').serveRange([melk('vomar')])] });

    const running = first.post('/api/catalogue/refresh/ah');
    await slow.isAsked;

    expect((await second.post('/api/catalogue/refresh/vomar')).status).toBe(200);
    slow.answer();
    expect((await running).status).toBe(200);
  });

  it('can be refreshed again after a refresh that failed', async () => {
    const vomar = new FakeConnector('vomar').serveRange([melk('vomar')]);
    const first = createTestApp({ db: connection(), connectors: [vomar] });
    const second = createTestApp({ db: connection(), connectors: [vomar] });

    vomar.failWith = new Error('Vomar: down');
    expect((await first.post('/api/catalogue/refresh/vomar')).status).toBe(502);
    vomar.failWith = undefined;

    expect((await second.post('/api/catalogue/refresh/vomar')).status).toBe(200);
  });
});

/** Another process in the middle of writing to the database, for half a second more. */
async function anotherProcessWriting(): Promise<void> {
  const script = `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.argv[1]);
    db.exec('BEGIN IMMEDIATE');
    db.exec('UPDATE stores SET name = name');
    console.log('writing');
    setTimeout(() => db.exec('COMMIT'), 500);
  `;
  const child = spawn(process.execPath, ['-e', script, join(dir, 'shopping.db')], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise<void>((resolve, reject) => {
    child.stdout.once('data', () => resolve());
    child.once('exit', (code) => reject(new Error(`The other process exited with ${code}`)));
  });
}

describe('Writing while another process writes', () => {
  it('waits for it instead of failing', async () => {
    const api = createTestApp({ db: connection(), connectors: [new FakeConnector('vomar').serveRange([melk('vomar')])] });
    await anotherProcessWriting();

    const res = await api.post('/api/catalogue/refresh/vomar');

    expect(res).toEqual({ status: 200, body: { store: 'vomar', listings: 1, created: 1, updated: 0 } });
  });
});
