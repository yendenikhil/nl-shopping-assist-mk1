// The migration that makes Stores allowed by the Installation and chosen by Households (ADR-0014).
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';

const DIR = new URL('../migrations/', import.meta.url);
const MIGRATION = '202612211300_allowed-and-chosen-stores.sql';
const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();

function apply(db: DatabaseSync, list: string[]): void {
  for (const file of list) db.exec(readFileSync(new URL(file, DIR), 'utf8'));
}

it('allows every Store with Listings and gives them to Household 1', () => {
  const db = new DatabaseSync(':memory:');
  apply(db, files.filter((f) => f < MIGRATION));
  db.exec(`
    INSERT INTO listings (id, store, store_listing_id, name, price_cents, size_text, url, search_text, updated_at)
      VALUES (1, 'ah', 'a1', 'Melk', 149, '1 l', 'u', 'melk', '2026-12-01T00:00:00Z'),
             (2, 'ah', 'a2', 'Kaas', 349, '500 g', 'u', 'kaas', '2026-12-01T00:00:00Z'),
             (3, 'dirk', 'd1', 'Melk', 139, '1 l', 'u', 'melk', '2026-12-01T00:00:00Z');
  `);
  apply(db, [MIGRATION]);
  expect(db.prepare('SELECT store FROM allowed_stores ORDER BY store').all()).toEqual([{ store: 'ah' }, { store: 'dirk' }]);
  expect(db.prepare('SELECT household_id, store FROM household_stores ORDER BY store').all()).toEqual([
    { household_id: 1, store: 'ah' },
    { household_id: 1, store: 'dirk' },
  ]);
});

it('allows and chooses nothing on a fresh database', () => {
  const db = new DatabaseSync(':memory:');
  apply(db, files);
  expect(db.prepare('SELECT store FROM allowed_stores').all()).toEqual([]);
  expect(db.prepare('SELECT store FROM household_stores').all()).toEqual([]);
});
