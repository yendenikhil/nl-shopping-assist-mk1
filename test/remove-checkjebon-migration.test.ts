import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { createTestApp } from './support/test-app.ts';

const DIR = new URL('../migrations/', import.meta.url);
const REMOVE = '202612192008_remove-checkjebon.sql';

/**
 * A database as the daily import left it on 18 December, Vomar's part of Checkjebon unchanged since
 * 10 September: a Vomar Listing only ever imported, one fetched live the same day, one gone from the
 * dataset in August, and an AH Listing whose part changes daily.
 */
function databaseFromCheckjebon(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
  const run = (file: string) => db.exec(readFileSync(new URL(file, DIR), 'utf8'));
  files.filter((f) => f < REMOVE).forEach(run);

  const insert = db.prepare(
    `INSERT INTO listings (store, store_listing_id, name, price_cents, size_text, url, search_text, updated_at, live_at)
     VALUES (?, ?, ?, 100, '1 l', '', ?, ?, ?)`,
  );
  const listing = (store: string, name: string, updatedAt: string, liveAt: string | null = null) =>
    insert.run(store, name, name, name, updatedAt, liveAt);
  listing('vomar', 'melk', '2026-12-18T07:00:00.000Z');
  listing('vomar', 'karnemelk', '2026-12-18T09:00:00.000Z', '2026-12-18T09:00:00.000Z');
  listing('vomar', 'geitenmelk', '2026-08-01T07:00:00.000Z');
  listing('ah', 'chocolademelk', '2026-12-18T07:00:00.000Z');

  db.exec(`UPDATE stores SET catalogue_fingerprint = 'x', catalogue_unchanged_since = '2026-09-10T07:00:00.000Z' WHERE code = 'vomar'`);
  db.exec(`UPDATE stores SET catalogue_fingerprint = 'y', catalogue_unchanged_since = '2026-12-18T07:00:00.000Z' WHERE code = 'ah'`);
  db.exec(`INSERT INTO baseline_imports (imported_at, listings, file_changed_at)
           VALUES ('2026-12-18T07:00:00.000Z', 4, '2026-12-12T06:00:00.000Z')`);

  files.filter((f) => f >= REMOVE).forEach(run);
  return db;
}

describe('Removing Checkjebon', () => {
  it("keeps dating a frozen Store's prices by when they last changed, leaving live ones alone", async () => {
    const api = createTestApp({ db: databaseFromCheckjebon(), now: '2026-12-19T12:00:00Z' });

    const { results } = (await api.get('/api/search?q=melk')).body;

    expect(Object.fromEntries(results.map((l: { name: string; updatedAt: string }) => [l.name, l.updatedAt]))).toEqual({
      melk: '2026-09-10T07:00:00.000Z',
      karnemelk: '2026-12-18T09:00:00.000Z',
      geitenmelk: '2026-08-01T07:00:00.000Z',
      chocolademelk: '2026-12-18T07:00:00.000Z',
    });
  });

  it('drops the record of the imports and the fingerprints', () => {
    const db = databaseFromCheckjebon();

    const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all().map((row) => row.name);
    const columns = db.prepare(`SELECT name FROM pragma_table_info('stores')`).all().map((row) => row.name);
    expect(tables).not.toContain('baseline_imports');
    expect(columns.filter((name) => String(name).startsWith('catalogue_'))).toEqual([]);
  });
});
