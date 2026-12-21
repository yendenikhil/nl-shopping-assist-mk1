/**
 * SQLite via Node's built-in `node:sqlite` (no native build step, so it installs cleanly on a
 * Raspberry Pi). `openDatabase(':memory:')` gives tests a fresh, fully migrated database.
 */
import { DatabaseSync } from 'node:sqlite';
import { dirname } from 'node:path';
import { systemClock } from '../clock.ts';
import { backupDatabase, pruneAutomaticBackups } from './backup.ts';
import { runMigrations, type MigrationOptions } from './migrations.ts';

export type Database = DatabaseSync;

/**
 * Opens and migrates the database. Before pending migrations run on a database that holds data, it
 * is backed up into `backups/` beside it (the last 5 such backups are kept); when that fails, this
 * throws and nothing is migrated.
 */
export function openDatabase(path: string, options: Pick<MigrationOptions, 'migrationsDir'> = {}): Database {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  // The scheduler's jobs run in their own processes next to the server; wait for the other's write
  // transaction instead of failing with SQLITE_BUSY.
  db.exec('PRAGMA busy_timeout = 30000');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  try {
    runMigrations(db, {
      ...options,
      beforeMigrating: () => {
        if (path === ':memory:') return undefined;
        let made: string | undefined;
        try {
          made = backupDatabase(path, systemClock.now(), 'before-migration');
          pruneAutomaticBackups(dirname(path), 5);
        } catch (error) {
          throw new Error(`Cannot make the backup before migrating, so the app will not start: ${(error as Error).message}`);
        }
        console.log(`Database backed up to ${made} before migrating`);
        return made;
      },
    });
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

/**
 * Runs `fn` in a transaction: all of its writes land, or none do. It takes the write lock at once:
 * a transaction that reads first and only then asks for it fails straight away when another process
 * is writing, instead of waiting out `busy_timeout`.
 *
 * Inside a transaction already (a change that writes its Activity entry around a function that has its
 * own transaction), `fn` simply joins it: the outer one commits or rolls back all of it.
 */
export function transaction<T>(db: Database, fn: () => T): T {
  if (db.isTransaction) return fn();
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
