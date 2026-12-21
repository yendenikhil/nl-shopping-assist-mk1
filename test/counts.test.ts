// `npm run counts`: row counts of the main tables, read-only, as a person runs it against a database file.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.ts';

const CLI = fileURLToPath(new URL('../src/cli/counts.ts', import.meta.url));

let dir: string;
let database: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'counts-'));
  database = join(dir, 'shopping.db');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const counts = () => spawnSync(process.execPath, [CLI], { env: { ...process.env, DATABASE_PATH: database }, encoding: 'utf8' });

describe('Counting rows', () => {
  it('prints each main table, and changes nothing', () => {
    const db = openDatabase(database);
    db.exec("INSERT INTO households (id, name) VALUES (2, 'Next door')");
    db.close();
    const before = readFileSync(database);

    const { status, stdout } = counts();

    expect(status).toBe(0);
    const lines = stdout.trim().split('\n');
    expect(lines.map((line) => line.split(':')[0])).toEqual([
      'items', 'trips', 'trip items', 'purchases', 'products', 'listings', 'price history', 'matches', 'household pairs', 'households', 'members', 'settings',
    ]);
    expect(lines).toContain('households: 2');
    expect(lines).toContain('items: 0');
    expect(readFileSync(database).equals(before)).toBe(true);
    expect(readdirSync(dir)).not.toContain('backups'); // the -wal and -shm files of a WAL database being read are no backup
  });

  it('has nothing to count on a new install, and makes no database', () => {
    const { status, stderr } = counts();

    expect(status).toBe(1);
    expect(stderr).toContain('No database');
    expect(existsSync(database)).toBe(false);
  });

  it('does not migrate a database from an older version', () => {
    const db = openDatabase(database);
    db.exec('DROP TABLE household_pairs');
    db.close();

    const { stdout } = counts();

    expect(stdout).toContain('household pairs: not in this database');
    expect(stdout).toContain('items: 0');
  });
});
