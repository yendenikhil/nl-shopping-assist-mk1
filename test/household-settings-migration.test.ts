// The migration that makes settings and pushed Offers a Household's: what the existing household had becomes Household 1's.
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';

const DIR = new URL('../migrations/', import.meta.url);
const MIGRATION = '202612211200_household-settings.sql';
const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();

function apply(db: DatabaseSync, list: string[]): void {
  for (const file of list) db.exec(readFileSync(new URL(file, DIR), 'utf8'));
}

it('gives all five settings and every pushed Offer to Household 1', () => {
  const db = new DatabaseSync(':memory:');
  apply(db, files.filter((f) => f < MIGRATION));
  db.exec(`
    INSERT INTO listings (id, store, store_listing_id, name, price_cents, size_text, url, search_text, updated_at)
      VALUES (1, 'ah', 'a1', 'Melk', 149, '1 l', 'u', 'melk', '2026-12-01T00:00:00Z');
    INSERT INTO settings (key, value) VALUES ('moveThresholdCents', '75'), ('storeCap', '2'),
      ('homeBranches', '{"ah":"Sierplein"}'), ('ntfyServerUrl', '"https://ntfy.sh"'), ('ntfyTopic', '"boodschappen"');
    INSERT INTO pushed_offers (listing_id, valid_from, valid_until, mechanism, pushed_at) VALUES (1, '2026-12-01', '2026-12-07', '{}', 'x');
  `);

  db.exec('PRAGMA foreign_keys = OFF'); // as the migration runner does
  apply(db, [MIGRATION]);
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

  expect(db.prepare('SELECT household_id, key, value FROM settings ORDER BY key').all()).toEqual([
    { household_id: 1, key: 'homeBranches', value: '{"ah":"Sierplein"}' },
    { household_id: 1, key: 'moveThresholdCents', value: '75' },
    { household_id: 1, key: 'ntfyServerUrl', value: '"https://ntfy.sh"' },
    { household_id: 1, key: 'ntfyTopic', value: '"boodschappen"' },
    { household_id: 1, key: 'storeCap', value: '2' },
  ]);
  expect(db.prepare('SELECT household_id, listing_id FROM pushed_offers').all()).toEqual([{ household_id: 1, listing_id: 1 }]);
});
