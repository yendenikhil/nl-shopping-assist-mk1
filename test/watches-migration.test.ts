import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';

const DIR = new URL('../migrations/', import.meta.url);
const CONVERSION = '202612140000_watch-whole-list.sql';

/** A database as it was before the conversion, holding old manual Watches. */
function databaseBeforeConversion(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(DIR).filter((f) => f.endsWith('.sql') && f < CONVERSION).sort()) {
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

it('turns manual Watches whose Product is not on the List into unpicked Items, once', () => {
  const db = databaseBeforeConversion();
  db.exec(`INSERT INTO products (id, brand, good_key, created_at) VALUES (1,'a','a','x'), (2,'b','b','x'), (3,'c','c','x'), (4,'d','d','x')`);
  listing(db, 1, 'On the List', 1);
  listing(db, 2, 'Fallback of an Item', 2);
  listing(db, 3, 'Watched only', 3);
  listing(db, 4, 'Watched off', 4);
  listing(db, 5, 'Own label', null);
  listing(db, 6, 'Watched only, twin', 3);
  db.exec(`INSERT INTO items (kind, listing_id, fallback_listing_id, quantity, added_at) VALUES ('product', 1, 2, 1, '2026-12-01T00:00:00Z')`);
  db.exec(`INSERT INTO watches (listing_id, watched, decided_at) VALUES
    (1, 1, '2026-12-02T00:00:00Z'), (2, 1, '2026-12-02T00:00:00Z'), (3, 1, '2026-12-03T00:00:00Z'),
    (6, 1, '2026-12-03T01:00:00Z'), (4, 0, '2026-12-03T00:00:00Z'), (5, 1, '2026-12-04T00:00:00Z')`);

  db.exec(readFileSync(new URL(CONVERSION, DIR), 'utf8'));

  expect(db.prepare('SELECT kind, listing_id, quantity, picked, removed_at FROM items ORDER BY id').all()).toEqual([
    expect.objectContaining({ listing_id: 1 }),
    { kind: 'product', listing_id: 3, quantity: 1, picked: 0, removed_at: null },
    { kind: 'store_brand', listing_id: 5, quantity: 1, picked: 0, removed_at: null },
  ]);
  expect(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'watches'").get()).toBeUndefined();
});
