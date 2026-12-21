// The migration that records Match decisions as the Household's own pairs of Store product ids (#125).
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';

const DIR = new URL('../migrations/', import.meta.url);
const MIGRATION = '202612211100_household-pairs.sql';
const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();

function apply(db: DatabaseSync, list: string[]): void {
  for (const file of list) db.exec(readFileSync(new URL(file, DIR), 'utf8'));
}

type Pair = { a: string; b: string; same: number };
const pairs = (db: DatabaseSync): Pair[] =>
  db
    .prepare(
      `SELECT store_a || ':' || id_a AS a, store_b || ':' || id_b AS b, same FROM household_pairs
       WHERE household_id = 1 ORDER BY a, b`,
    )
    .all() as unknown as Pair[];

function seed(db: DatabaseSync): void {
  apply(db, files.filter((f) => f < MIGRATION));
  db.exec(`
    INSERT INTO products (id, brand, good_key, created_at) VALUES (1, 'x', 'x', 'x'), (2, 'x', 'x', 'x'), (3, 'x', 'x', 'x'), (4, 'x', 'x', 'x');
    INSERT INTO listings (id, store, store_listing_id, name, price_cents, size_text, url, search_text, updated_at, product_id) VALUES
      (1, 'ah', 'a1', 'A', 100, '1', 'u', 'a', 'x', 1),
      (2, 'jumbo', 'j2', 'B', 100, '1', 'u', 'b', 'x', 1),
      (3, 'dirk', 'd3', 'C', 100, '1', 'u', 'c', 'x', 1),
      (4, 'ah', 'a4', 'D', 100, '1', 'u', 'd', 'x', 2),
      (5, 'jumbo', 'j5', 'E', 100, '1', 'u', 'e', 'x', 3),
      (6, 'dirk', 'd6', 'F', 100, '1', 'u', 'f', 'x', 4);
    INSERT INTO matches (listing_id, product_id, status, score, differences, created_at) VALUES
      (2, 1, 'auto', 1, '[]', 'x'),
      (3, 1, 'confirmed', 1, '[]', 'x'),
      (4, 3, 'rejected', 0, '[]', 'x'),
      (6, 2, 'pending', 0.8, '[]', 'x');
  `);
}

it('turns a confirmed Match into "same" pairs with every other Listing of the Product, and a rejected one into "not same" pairs', () => {
  const db = new DatabaseSync(':memory:');
  seed(db);
  db.exec('PRAGMA foreign_keys = OFF');
  apply(db, [MIGRATION]);

  // Confirmed (3, P1): same as 1 and 2. Rejected (4, P3): not the same as 5. Auto and pending: no pair.
  expect(pairs(db)).toEqual([
    { a: 'ah:a1', b: 'dirk:d3', same: 1 },
    { a: 'dirk:d3', b: 'jumbo:j2', same: 1 },
    { a: 'ah:a4', b: 'jumbo:j5', same: 0 },
  ].sort((x, y) => (x.a + x.b < y.a + y.b ? -1 : 1)));
});

it('reproduces today\'s Products for Household 1: automatic links plus "same" pairs give the Products the Listings are on', () => {
  const db = new DatabaseSync(':memory:');
  seed(db);
  const today = db.prepare('SELECT product_id, GROUP_CONCAT(store || \':\' || store_listing_id) AS ls FROM listings GROUP BY product_id').all();
  db.exec('PRAGMA foreign_keys = OFF');
  apply(db, [MIGRATION]);

  // Union-find over: the shared automatic links (matches 'auto' tie the Listing to its Product's others) and Household 1's "same" pairs.
  const ids = db.prepare('SELECT store || \':\' || store_listing_id AS k, id FROM listings').all() as unknown as Array<{ k: string; id: number }>;
  const parent = new Map(ids.map((l) => [l.k, l.k]));
  const find = (k: string): string => (parent.get(k) === k ? k : find(parent.get(k)!));
  const join = (a: string, b: string) => parent.set(find(a), find(b));
  join('ah:a1', 'jumbo:j2'); // the automatic link
  for (const p of pairs(db).filter((p) => p.same === 1)) join(p.a, p.b);
  const rebuilt = new Map<string, string[]>();
  for (const l of ids) rebuilt.set(find(l.k), [...(rebuilt.get(find(l.k)) ?? []), l.k]);
  const normal = (g: string[][]) => g.map((x) => [...x].sort()).sort();
  expect(normal([...rebuilt.values()])).toEqual(normal(today.map((t) => String(t.ls).split(','))));
});

it('writes nothing for a database with no decisions, and holds one verdict per pair', () => {
  const db = new DatabaseSync(':memory:');
  apply(db, files);
  expect(pairs(db)).toEqual([]);
  expect(() => db.exec(`INSERT INTO household_pairs (household_id, store_a, id_a, store_b, id_b, same) VALUES (9, 'ah', 'a', 'jumbo', 'b', 1)`)).toThrow();
  db.exec(`INSERT INTO household_pairs (household_id, store_a, id_a, store_b, id_b, same) VALUES (1, 'ah', 'a', 'jumbo', 'b', 1)`);
  expect(() => db.exec(`INSERT INTO household_pairs (household_id, store_a, id_a, store_b, id_b, same) VALUES (1, 'ah', 'a', 'jumbo', 'b', 0)`)).toThrow();
});
