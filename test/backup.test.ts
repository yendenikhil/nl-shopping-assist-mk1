// The backup the update scripts make before the new version migrates the database (#81). It is its
// own command, run here as the scripts run it, against a database file on disk.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const CLI = fileURLToPath(new URL('../src/cli/backup.ts', import.meta.url));

let dir: string;
let database: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'backup-'));
  database = join(dir, 'shopping.db');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const backup = () => spawnSync(process.execPath, [CLI], { env: { ...process.env, DATABASE_PATH: database }, encoding: 'utf8' });
const backups = () => (existsSync(join(dir, 'backups')) ? readdirSync(join(dir, 'backups')) : []);
const tables = (path: string) => {
  const db = new DatabaseSync(path, { readOnly: true });
  const names = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`).all().map((row) => row.name);
  db.close();
  return names;
};

/** A database as an older version of the app left it, still open as under a running server. */
function runningOldApp(): DatabaseSync {
  const db = new DatabaseSync(database);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('CREATE TABLE list (name TEXT)');
  // Still in the write-ahead log, not in the database file: a copy of the file alone would miss it.
  db.exec(`INSERT INTO list VALUES ('melk')`);
  return db;
}

describe('Backing up the database', () => {
  it('writes everything in the database to a new file, says where, and migrates neither', () => {
    const app = runningOldApp();

    const { status, stdout } = backup();

    expect(status).toBe(0);
    const [name] = backups();
    const copy = join(dir, 'backups', name!);
    expect(name).toMatch(/^shopping-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.db$/);
    expect(stdout).toContain(copy);
    expect(tables(copy)).toEqual(['list']);
    expect(tables(database)).toEqual(['list']);
    const restored = new DatabaseSync(copy, { readOnly: true });
    expect(restored.prepare('SELECT name FROM list').all()).toEqual([{ name: 'melk' }]);
    restored.close();
    app.close();
  });

  it('keeps the earlier backups', () => {
    runningOldApp().close();

    backup();
    backup();

    expect(backups()).toHaveLength(2);
  });

  it('has nothing to do on a new install, and makes no database', () => {
    const { status, stdout } = backup();

    expect(status).toBe(0);
    expect(stdout).toContain('nothing to back up');
    expect(existsSync(database)).toBe(false);
    expect(backups()).toEqual([]);
  });

  it('fails, leaving no partial file, when the database cannot be read', () => {
    writeFileSync(database, 'not a database, though long enough to be taken for one: '.repeat(100));

    const { status, stderr } = backup();

    expect(status).toBe(1);
    expect(stderr).toContain('Backup failed');
    expect(backups()).toEqual([]);
  });

  it('fails when the backup cannot be written, leaving the database alone', () => {
    runningOldApp().close();
    writeFileSync(join(dir, 'backups'), 'a file where the folder should be');
    const before = readFileSync(database);

    const { status, stderr } = backup();

    expect(status).toBe(1);
    expect(stderr).toContain('Backup failed');
    expect(readFileSync(database)).toEqual(before);
  });
});
