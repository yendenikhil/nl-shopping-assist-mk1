/**
 * SQLite via Node's built-in `node:sqlite` (no native build step, so it installs cleanly on a
 * Raspberry Pi). `openDatabase(':memory:')` gives tests a fresh, fully migrated database.
 */
import { DatabaseSync } from 'node:sqlite';
import { runMigrations } from './migrations.ts';

export type Database = DatabaseSync;

export function openDatabase(path: string): Database {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  // The scheduler's jobs run in their own processes next to the server; wait for the other's write
  // transaction instead of failing with SQLITE_BUSY.
  db.exec('PRAGMA busy_timeout = 30000');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  runMigrations(db);
  return db;
}

/**
 * Runs `fn` in a transaction: all of its writes land, or none do. It takes the write lock at once:
 * a transaction that reads first and only then asks for it fails straight away when another process
 * is writing, instead of waiting out `busy_timeout`.
 */
export function transaction<T>(db: Database, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
