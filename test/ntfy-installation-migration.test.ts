// The migration that makes the ntfy server the Installation's (ADR-0013): Household 1's moves up; a Household keeps only its topic.
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';

const DIR = new URL('../migrations/', import.meta.url);
const MIGRATION = '202612220200_ntfy-server-installation.sql';
const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();

function upgrade(settings: string): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  for (const file of files.filter((f) => f < MIGRATION)) db.exec(readFileSync(new URL(file, DIR), 'utf8'));
  db.exec(settings);
  db.exec('PRAGMA foreign_keys = OFF'); // as the migration runner does
  db.exec(readFileSync(new URL(MIGRATION, DIR), 'utf8'));
  return db;
}

it("moves Household 1's ntfy server to the Installation and leaves it its topic", () => {
  const db = upgrade(`INSERT INTO settings (household_id, key, value) VALUES (1, 'ntfyServerUrl', '"http://pi:8080"'), (1, 'ntfyTopic', '"deals"'), (1, 'storeCap', '2')`);

  expect(db.prepare('SELECT key, value FROM installation_settings').all()).toEqual([{ key: 'ntfyServer', value: '"http://pi:8080"' }]);
  expect(db.prepare('SELECT key, value FROM settings ORDER BY key').all()).toEqual([
    { key: 'ntfyTopic', value: '"deals"' },
    { key: 'storeCap', value: '2' },
  ]);
});

it('keeps the push off for a Household that had a topic but no server', () => {
  const db = upgrade(`INSERT INTO settings (household_id, key, value) VALUES (1, 'ntfyTopic', '"deals"')`);

  expect(db.prepare('SELECT * FROM installation_settings').all()).toEqual([]);
  expect(db.prepare('SELECT * FROM settings').all()).toEqual([]);
});
