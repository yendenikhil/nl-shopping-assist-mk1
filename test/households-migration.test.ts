// The migration that gives the database Households: the household's existing data becomes Household 1's.
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';

const DIR = new URL('../migrations/', import.meta.url);
const MIGRATION = '202612210900_households.sql';
const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();

function apply(db: DatabaseSync, list: string[]): void {
  for (const file of list) db.exec(readFileSync(new URL(file, DIR), 'utf8'));
}

it('puts every Item, rejected suggestion and Trip in Household 1, and leaves shared data without a Household', () => {
  const db = new DatabaseSync(':memory:');
  apply(db, files.filter((f) => f < MIGRATION));
  db.exec(`
    INSERT INTO listings (id, store, store_listing_id, name, price_cents, size_text, url, search_text, updated_at)
      VALUES (1, 'ah', 'a1', 'Melk', 149, '1 l', 'u', 'melk', '2026-12-01T00:00:00Z');
    INSERT INTO price_history (listing_id, price_date, price_cents, recorded_at) VALUES (1, '2026-12-01', 149, 'x');
    INSERT INTO offers (listing_id, mechanism, description, valid_from, valid_until, fetched_at)
      VALUES (1, '{}', '1+1', '2026-12-01', '2026-12-07', 'x');
    INSERT INTO items (id, kind, listing_id, quantity, added_at) VALUES (1, 'product', 1, 1, 'x'), (2, 'product', 1, 2, 'x');
    INSERT INTO item_rejected_suggestions (item_id, suggestion_id, rejected_at) VALUES (1, 'upsize-9', 'x');
    INSERT INTO trips (id, status, created_at, closed_at) VALUES (7, 'closed', 'x', 'x'), (8, 'draft', 'x', NULL), (9, 'draft', 'x', NULL);
    DELETE FROM trips WHERE id = 9;
    INSERT INTO trip_items (trip_id, item_id, quantity, listing_id, store, ticked_at) VALUES (7, 1, 1, 1, 'ah', 'x');
  `);

  db.exec('PRAGMA foreign_keys = OFF'); // as the migration runner does, so tables may be rebuilt
  apply(db, [MIGRATION]);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

  expect(db.prepare('SELECT id FROM households').all()).toEqual([{ id: 1 }]);
  expect(db.prepare('SELECT DISTINCT household_id FROM items').all()).toEqual([{ household_id: 1 }]);
  expect(db.prepare('SELECT COUNT(*) AS n FROM items').get()).toEqual({ n: 2 });
  expect(db.prepare('SELECT household_id FROM item_rejected_suggestions').all()).toEqual([{ household_id: 1 }]);
  expect(db.prepare('SELECT id, household_id FROM trips ORDER BY id').all()).toEqual([
    { id: 7, household_id: 1 },
    { id: 8, household_id: 1 },
  ]);
  // A discarded Trip's id is still never reused.
  expect(Number(db.prepare("INSERT INTO trips (household_id, status, created_at) VALUES (1, 'draft', 'x')").run().lastInsertRowid)).toBe(10);
  expect(db.prepare('SELECT COUNT(*) AS n FROM trip_items').get()).toEqual({ n: 1 });
  // The shared data is untouched and has no Household.
  for (const table of ['listings', 'price_history', 'offers']) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    expect(columns, table).not.toContain('household_id');
  }
});

it('requires a Household for every Item, rejected suggestion and Trip from then on', () => {
  const db = new DatabaseSync(':memory:');
  apply(db, files);
  db.exec(`INSERT INTO listings (id, store, store_listing_id, name, price_cents, size_text, url, search_text, updated_at)
    VALUES (1, 'ah', 'a1', 'Melk', 149, '1 l', 'u', 'melk', 'x')`);
  expect(() => db.exec("INSERT INTO items (kind, listing_id, quantity, added_at) VALUES ('product', 1, 1, 'x')")).toThrow();
  expect(() => db.exec("INSERT INTO trips (status, created_at) VALUES ('draft', 'x')")).toThrow();
});
