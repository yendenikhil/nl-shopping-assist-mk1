/**
 * Migrations are plain `.sql` files in /migrations, named `YYYYMMDDHHMM_<slug>.sql`.
 * Every file not yet recorded in `schema_migrations` is applied, in file-name order, all of them
 * together in ONE transaction: they all land or none does (#119). Applied files are tracked by
 * name, not by a counter, so two tickets developed in parallel can each add a migration without
 * clashing; a migration that sorts before one already applied still runs. Never edit a migration
 * once it has been merged.
 */
import { readdirSync, readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';

const DEFAULT_MIGRATIONS_DIR = new URL('../../migrations/', import.meta.url);

export interface MigrationOptions {
  /** Where the `.sql` files are; tests point it at their own. */
  migrationsDir?: URL | string;
  /** Called when there is something to run on a database that already holds data; throwing stops the migration. */
  beforeMigrating?: () => string | undefined;
}

export function runMigrations(db: DatabaseSync, options: MigrationOptions = {}): void {
  const dir = options.migrationsDir ?? DEFAULT_MIGRATIONS_DIR;
  const base = typeof dir === 'string' ? new URL(`file://${dir.endsWith('/') ? dir : `${dir}/`}`) : dir;
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const applied = new Set(
    db.prepare('SELECT name FROM schema_migrations').all().map((row) => String(row.name)),
  );
  const known = readdirSync(base).filter((file) => file.endsWith('.sql'));
  const unknown = [...applied].filter((name) => !known.includes(name)).sort();
  if (unknown.length > 0) {
    throw new Error(
      `This database was written by a newer version: it has migrations this version does not know (${unknown.join(', ')}). ` +
        `Run the newer version again, or roll back as the README describes (restore the backup made before that update).`,
    );
  }
  const pending = known.filter((file) => !applied.has(file)).sort();
  if (pending.length === 0) return;

  const backup = applied.size > 0 ? options.beforeMigrating?.() : undefined;

  // foreign_keys cannot change inside a transaction; off, so a migration may rebuild a table others point to.
  const foreignKeys = (db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys;
  db.exec('PRAGMA foreign_keys = OFF');
  let current = '';
  try {
    db.exec('BEGIN');
    try {
      for (const file of pending) {
        current = file;
        db.exec(readFileSync(new URL(file, base), 'utf8'));
        // Bookkeeping timestamp only; domain time always comes from the injected Clock.
        db.prepare("INSERT INTO schema_migrations (name, applied_at) VALUES (?, datetime('now'))").run(file);
      }
      current = '';
      const broken = db.prepare('PRAGMA foreign_key_check').all();
      if (broken.length > 0) {
        throw new Error(`foreign key check failed: ${broken.length} violation(s), first in table ${String(broken[0]!.table)}`);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      const where = current ? `Migration ${current}` : 'The migrations';
      throw new Error(
        `${where} failed, none of the ${pending.length} pending migrations was applied: ${(error as Error).message}` +
          (backup ? ` (the backup made before is ${backup})` : ''));
    }
  } finally {
    if (foreignKeys === 1) db.exec('PRAGMA foreign_keys = ON');
  }
}
