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
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  runMigrations(db);
  return db;
}

/** Runs `fn` in a transaction: all of its writes land, or none do. */
export function transaction<T>(db: Database, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
