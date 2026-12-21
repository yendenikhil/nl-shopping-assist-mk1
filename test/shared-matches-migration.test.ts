// The migration that rebuilds the shared Products from automatic Matches alone (#126, ADR-0011):
// what only hand links, confirmations or rejections held together becomes Household 1's own.
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';

const DIR = new URL('../migrations/', import.meta.url);
const MIGRATION = '202612211500_shared-matches-automatic-only.sql';
const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();

function apply(db: DatabaseSync, list: string[]): void {
  for (const file of list) db.exec(readFileSync(new URL(file, DIR), 'utf8'));
}

function seed(db: DatabaseSync): void {
  apply(db, files.filter((f) => f < MIGRATION));
  db.exec(`
    INSERT INTO products (id, brand, good_key, created_at) VALUES (1, 'x', 'x', 't'), (2, 'x', 'x', 't'), (3, 'x', 'x', 't'), (4, 'x', 'x', 't'), (5, 'x', 'x', 't');
    INSERT INTO listings (id, store, store_listing_id, name, price_cents, size_text, url, search_text, updated_at, product_id) VALUES
      (1, 'ah', 'a1', 'A', 100, '1', 'u', 'a', 'x', 1),
      (2, 'jumbo', 'j2', 'B', 100, '1', 'u', 'b', 'x', 1),
      (3, 'dirk', 'd3', 'C', 100, '1', 'u', 'c', 'x', 1),
      (4, 'ah', 'a4', 'D', 100, '1', 'u', 'd', 'x', 2),
      (5, 'jumbo', 'j5', 'E', 100, '1', 'u', 'e', 'x', 3),
      (6, 'dirk', 'd6', 'F', 100, '1', 'u', 'f', 'x', 4),
      (7, 'ah', 'a7', 'G', 100, '1', 'u', 'g', 'x', 5),
      (8, 'jumbo', 'j8', 'H', 100, '1', 'u', 'h', 'x', 5);
    INSERT INTO matches (listing_id, product_id, status, score, differences, created_at) VALUES
      (2, 1, 'auto', 1, '[]', 't'),
      (3, 1, 'confirmed', 0.8, '[{"kind":"size"}]', 't'),
      (4, 3, 'rejected', 0.8, '[{"kind":"size"}]', 't'),
      (6, 2, 'pending', 0.8, '[]', 't'),
      (8, 5, 'confirmed', 1, '[]', 't');
  `);
}

type Groups = string[][];
const normal = (g: Groups): Groups => g.map((x) => [...x].sort()).sort();

/** The Products as a Household sees them: the shared Products, with its "same" pairs joining them. */
function groupsOf(db: DatabaseSync, household: number): Groups {
  const ids = db.prepare("SELECT store || ':' || store_listing_id AS k, product_id FROM listings").all() as unknown as Array<{ k: string; product_id: number }>;
  const parent = new Map(ids.map((l) => [l.k, l.k]));
  const find = (k: string): string => (parent.get(k) === k ? k : find(parent.get(k)!));
  const join = (a: string, b: string) => parent.set(find(a), find(b));
  for (const a of ids) for (const b of ids) if (a.product_id === b.product_id) join(a.k, b.k);
  const same = db
    .prepare("SELECT store_a || ':' || id_a AS a, store_b || ':' || id_b AS b FROM household_pairs WHERE household_id = ? AND same = 1")
    .all(household) as unknown as Array<{ a: string; b: string }>;
  for (const p of same) join(p.a, p.b);
  const out = new Map<string, string[]>();
  for (const l of ids) out.set(find(l.k), [...(out.get(find(l.k)) ?? []), l.k]);
  return normal([...out.values()]);
}

const sharedGroups = (db: DatabaseSync): Groups => {
  const rows = db.prepare("SELECT product_id, store || ':' || store_listing_id AS k FROM listings").all() as unknown as Array<{ product_id: number; k: string }>;
  const out = new Map<number, string[]>();
  for (const r of rows) out.set(r.product_id, [...(out.get(r.product_id) ?? []), r.k]);
  return normal([...out.values()]);
};

it('leaves Household 1 with exactly today\'s Products', () => {
  const db = new DatabaseSync(':memory:');
  seed(db);
  const today = groupsOf(db, 1);
  apply(db, [MIGRATION]);
  expect(groupsOf(db, 1)).toEqual(today);
  expect(today).toEqual(normal([['ah:a1', 'jumbo:j2', 'dirk:d3'], ['ah:a4'], ['jumbo:j5'], ['dirk:d6'], ['ah:a7', 'jumbo:j8']]));
});

it('shares the automatic Matches alone: a hand link or confirmation is no longer in the shared Products', () => {
  const db = new DatabaseSync(':memory:');
  seed(db);
  apply(db, [MIGRATION]);
  expect(sharedGroups(db)).toEqual(normal([['ah:a1', 'jumbo:j2'], ['dirk:d3'], ['ah:a4'], ['jumbo:j5'], ['dirk:d6'], ['ah:a7'], ['jumbo:j8']]));
});

it('puts a proposal the first Household decided back as pending, for the others to answer', () => {
  const db = new DatabaseSync(':memory:');
  seed(db);
  apply(db, [MIGRATION]);
  const rows = db.prepare('SELECT listing_id, product_id, status FROM matches ORDER BY listing_id').all().map((r) => ({ ...r }));
  // (3, P1) was a proposal confirmed and (4, P3) one rejected: pending again. (8, P5) was a hand link: gone. (2) stays auto.
  expect(rows).toEqual([
    { listing_id: 2, product_id: 1, status: 'auto' },
    { listing_id: 3, product_id: 1, status: 'pending' },
    { listing_id: 4, product_id: 3, status: 'pending' },
    { listing_id: 6, product_id: 2, status: 'pending' },
  ]);
});

it('keeps every Listing on a Product, with the brand of the Product it left', () => {
  const db = new DatabaseSync(':memory:');
  seed(db);
  apply(db, [MIGRATION]);
  expect(db.prepare('SELECT COUNT(*) AS n FROM listings WHERE product_id IS NULL').get()).toEqual({ n: 0 });
  expect(db.prepare("SELECT COUNT(*) AS n FROM products WHERE brand <> 'x' OR created_at <> 't'").get()).toEqual({ n: 0 });
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
