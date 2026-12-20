// Updating can never leave the database half-converted or lost (#119): a backup first, all pending
// migrations in one transaction, and no running a database a newer version wrote.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.ts';
import { runMigrations } from '../src/db/migrations.ts';

let dir: string;
let migrations: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'migration-safety-'));
  migrations = join(dir, 'migrations');
  mkdirSync(migrations);
  path = join(dir, 'shopping.db');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const add = (name: string, sql: string) => writeFileSync(join(migrations, name), sql);
const open = () => openDatabase(path, { migrationsDir: migrations });
const backups = () => (existsSync(join(dir, 'backups')) ? readdirSync(join(dir, 'backups')).sort() : []);
const tableNames = (db: DatabaseSync) =>
  db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`).all().map((row) => String(row.name));

it('makes no backup for a new database, and one before pending migrations run on an existing one', () => {
  add('202601010000_a.sql', 'CREATE TABLE a (x)');
  open().close();
  expect(backups()).toEqual([]);

  add('202601020000_b.sql', 'CREATE TABLE b (x)');
  const db = open();
  expect(tableNames(db)).toContain('b');
  expect(backups()).toHaveLength(1);
  const copy = new DatabaseSync(join(dir, 'backups', backups()[0]!), { readOnly: true });
  expect(tableNames(copy)).not.toContain('b');
  copy.close();
  db.close();
  open().close();
  expect(backups()).toHaveLength(1); // nothing pending: no new backup
});

it('refuses to start, saying why, when the backup cannot be made', () => {
  add('202601010000_a.sql', 'CREATE TABLE a (x)');
  open().close();
  writeFileSync(join(dir, 'backups'), 'a file where the folder should be');
  add('202601020000_b.sql', 'CREATE TABLE b (x)');
  expect(open).toThrow(/backup/i);
  const db = new DatabaseSync(path);
  expect(tableNames(db)).not.toContain('b');
  db.close();
});

it('keeps the last 5 automatic backups and never deletes one made by hand', () => {
  add('202601010000_a.sql', 'CREATE TABLE a (x)');
  open().close();
  mkdirSync(join(dir, 'backups'));
  writeFileSync(join(dir, 'backups', 'shopping-2020-01-01T00-00-00-000Z.db'), 'by hand');
  for (let i = 0; i < 8; i++) {
    add(`20260102000${i}_m${i}.sql`, `CREATE TABLE m${i} (x)`);
    open().close();
  }
  const files = backups();
  expect(files).toContain('shopping-2020-01-01T00-00-00-000Z.db');
  expect(files.filter((file) => file !== 'shopping-2020-01-01T00-00-00-000Z.db')).toHaveLength(5);
});

it('applies all pending migrations in one transaction: a failing one leaves none, and names the backup', () => {
  add('202601010000_a.sql', 'CREATE TABLE a (x)');
  open().close();
  add('202601020000_b.sql', 'CREATE TABLE b (x)');
  add('202601030000_c.sql', 'THIS IS NOT SQL');
  expect(open).toThrow(/202601030000_c\.sql[\s\S]*backup made before is [\s\S]*backups/);
  const db = new DatabaseSync(path);
  expect(tableNames(db)).not.toContain('b');
  expect(db.prepare('SELECT name FROM schema_migrations').all()).toHaveLength(1);
  db.close();
});

it('rolls back when the foreign keys do not hold before the commit', () => {
  add('202601010000_a.sql', 'CREATE TABLE p (id INTEGER PRIMARY KEY); CREATE TABLE c (p_id REFERENCES p(id)); INSERT INTO p VALUES (1); INSERT INTO c VALUES (1)');
  open().close();
  add('202601020000_b.sql', 'DELETE FROM p');
  expect(open).toThrow(/foreign key/i);
  const db = new DatabaseSync(path);
  expect(db.prepare('SELECT count(*) AS n FROM p').get()).toEqual({ n: 1 });
  db.close();
});

it('lets a migration rebuild a table other tables point to (foreign_keys is off during it)', () => {
  add('202601010000_a.sql', 'CREATE TABLE p (id INTEGER PRIMARY KEY); CREATE TABLE c (p_id REFERENCES p(id)); INSERT INTO p VALUES (1); INSERT INTO c VALUES (1)');
  open().close();
  add('202601020000_b.sql', 'CREATE TABLE p2 (id INTEGER PRIMARY KEY, y); INSERT INTO p2 (id) SELECT id FROM p; DROP TABLE p; ALTER TABLE p2 RENAME TO p');
  const db = open();
  expect(db.prepare('SELECT count(*) AS n FROM c').get()).toEqual({ n: 1 });
  expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
  db.close();
});

it('refuses a database that has a migration this version does not know, pointing to the rollback', () => {
  add('202601010000_a.sql', 'CREATE TABLE a (x)');
  add('202601020000_b.sql', 'CREATE TABLE b (x)');
  open().close();
  rmSync(join(migrations, '202601020000_b.sql'));
  expect(open).toThrow(/newer version[\s\S]*202601020000_b\.sql[\s\S]*[Rr]oll[\s\S]*README/);
});

it('runMigrations alone still migrates an in-memory database', () => {
  const db = new DatabaseSync(':memory:');
  runMigrations(db, { migrationsDir: migrations });
  expect(db.prepare('SELECT count(*) AS n FROM schema_migrations').get()).toEqual({ n: 0 });
});
