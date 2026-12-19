import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';

const DIR = new URL('../migrations/', import.meta.url);
const FORGET = '202612122114_forget-choices-of-items-off-trip.sql';

/** Every migration up to (or including) the one that forgets the choices of Items off their Trip. */
function migrated(including: boolean): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(DIR).filter((f) => f.endsWith('.sql') && (including ? f <= FORGET : f < FORGET)).sort()) {
    db.exec(readFileSync(new URL(file, DIR), 'utf8'));
  }
  return db;
}

it('forgets the Trip choices of Items no longer on that Trip, and keeps the rest', () => {
  const db = migrated(false);
  db.exec(`INSERT OR IGNORE INTO stores (code, name) VALUES ('ah', 'AH')`);
  db.exec(`INSERT INTO listings (id, store, store_listing_id, name, price_cents, size_text, url, search_text, updated_at)
           VALUES (1, 'ah', 's1', 'Pizza', 399, '', '', 'pizza', 'x')`);
  db.exec(`INSERT INTO trips (id, status, created_at) VALUES (7, 'draft', 'x')`);
  db.exec(`INSERT INTO items (id, kind, listing_id, quantity, added_at) VALUES (10, 'product', 1, 1, 'x'), (11, 'product', 1, 1, 'x')`);
  db.exec(`INSERT INTO trip_items (trip_id, item_id, quantity) VALUES (7, 10, 2)`);
  db.exec(`INSERT INTO trip_accepted_suggestions VALUES (7, 10, 'multibuy-2'), (7, 11, 'multibuy-3')`);
  db.exec(`INSERT INTO trip_rejected_options VALUES (7, 10, 1), (7, 11, 1)`);

  db.exec(readFileSync(new URL(FORGET, DIR), 'utf8'));

  expect(db.prepare('SELECT item_id, suggestion_id FROM trip_accepted_suggestions').all()).toEqual([
    { item_id: 10, suggestion_id: 'multibuy-2' },
  ]);
  expect(db.prepare('SELECT item_id FROM trip_rejected_options').all()).toEqual([{ item_id: 10 }]);
});

it('runs on a fresh database', () => {
  expect(() => migrated(true)).not.toThrow();
});
