import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.ts';

const DIR = new URL('../migrations/', import.meta.url);
const RESTORE = '202612150000_restore-bought-history.sql';

/** A database as it was before the restore, holding closed Trips whose bought Items left the List. */
function databaseBeforeRestore(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(DIR).filter((f) => f.endsWith('.sql') && f < RESTORE).sort()) {
    db.exec(readFileSync(new URL(file, DIR), 'utf8'));
  }
  return db;
}

function listing(db: DatabaseSync, id: number, name: string, productId: number | null): void {
  db.exec(`INSERT OR IGNORE INTO stores (code, name) VALUES ('ah', 'AH')`);
  db.prepare(
    `INSERT INTO listings (id, store, store_listing_id, name, price_cents, size_text, url, search_text, updated_at, product_id)
     VALUES (?, 'ah', ?, ?, 100, '', '', ?, '2026-12-01T00:00:00Z', ?)`,
  ).run(id, `s${id}`, name, name.toLowerCase(), productId);
}

let tripSeq = 0;
function trip(db: DatabaseSync, status: string): number {
  const id = ++tripSeq;
  db.prepare(`INSERT INTO trips (id, status, created_at) VALUES (?, ?, '2026-12-01T00:00:00Z')`).run(id, status);
  return id;
}

let itemSeq = 100;
/** A purchase row; its Item was taken off the List when the Trip closed, so it is a removed one. */
function bought(db: DatabaseSync, tripId: number, listingId: number, quantity: number, tickedAt: string | null): void {
  const itemId = ++itemSeq;
  db.prepare(
    `INSERT INTO items (id, kind, listing_id, quantity, added_at, removed_at) VALUES (?, 'product', ?, ?, 'x', 'y')`,
  ).run(itemId, listingId, quantity);
  db.prepare(
    `INSERT INTO trip_items (trip_id, item_id, quantity, listing_id, store, product, ticked_at)
     VALUES (?, ?, ?, ?, 'ah', 'chosen', ?)`,
  ).run(tripId, itemId, quantity, listingId, tickedAt);
}

const onList = (db: DatabaseSync) =>
  db.prepare('SELECT kind, listing_id, quantity, picked FROM items WHERE removed_at IS NULL ORDER BY id').all();

function populated(): DatabaseSync {
  const db = databaseBeforeRestore();
  db.exec(`INSERT INTO products (id, brand, good_key, created_at) VALUES (1,'a','a','x'),(2,'b','b','x'),(3,'c','c','x'),(4,'d','d','x'),(5,'e','e','x')`);
  listing(db, 1, 'Bought twice, old', 1);
  listing(db, 2, 'Bought twice, new', 1);
  listing(db, 3, 'Already on List', 2);
  listing(db, 4, 'Fallback on List', 3);
  listing(db, 5, 'Removed from List', 4);
  listing(db, 6, 'Own label', null);
  listing(db, 7, 'Not ticked', 5);
  listing(db, 8, 'Twin of Fallback on List', 3);
  const old = trip(db, 'closed');
  const recent = trip(db, 'closed');
  const open = trip(db, 'confirmed');
  bought(db, old, 1, 2, '2026-12-02T10:00:00Z');
  bought(db, recent, 2, 5, '2026-12-05T10:00:00Z');
  bought(db, old, 3, 1, '2026-12-02T10:00:00Z');
  bought(db, old, 8, 1, '2026-12-02T10:00:00Z');
  bought(db, old, 5, 3, '2026-12-02T10:00:00Z');
  bought(db, old, 6, 4, '2026-12-02T10:00:00Z');
  bought(db, old, 7, 1, null);
  bought(db, open, 7, 1, '2026-12-06T10:00:00Z');
  db.exec(`INSERT INTO items (id, kind, listing_id, fallback_listing_id, quantity, picked, added_at)
           VALUES (1, 'product', 3, 4, 7, 1, 'x')`);
  return db;
}

it('restores each bought Product once, unpicked, with its last quantity and Listing, leaving the List alone', () => {
  const db = populated();

  db.exec(readFileSync(new URL(RESTORE, DIR), 'utf8'));

  expect(onList(db)).toEqual([
    { kind: 'product', listing_id: 3, quantity: 7, picked: 1 }, // untouched
    { kind: 'product', listing_id: 5, quantity: 3, picked: 0 }, // its removed Item did not count
    { kind: 'store_brand', listing_id: 6, quantity: 4, picked: 0 },
    { kind: 'product', listing_id: 2, quantity: 5, picked: 0 }, // bought twice: the last one
  ]);
});

it('restores nothing more when run again', () => {
  const db = populated();
  const sql = readFileSync(new URL(RESTORE, DIR), 'utf8');
  db.exec(sql);
  const first = onList(db);
  db.exec(sql);
  expect(onList(db)).toEqual(first);
});

it('is applied once on startup and adds nothing to a fresh database', () => {
  const db = openDatabase(':memory:');
  expect(db.prepare('SELECT COUNT(*) AS n FROM items').get()).toEqual({ n: 0 });
  expect(db.prepare('SELECT name FROM schema_migrations WHERE name = ?').get(RESTORE)).toBeDefined();
});
