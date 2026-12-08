/**
 * Migrations are plain `.sql` files in /migrations, named `YYYYMMDDHHMM_<slug>.sql`.
 * Every file not yet recorded in `schema_migrations` is applied, in file-name order, each in
 * its own transaction. Applied files are tracked by name, not by a counter, so two tickets
 * developed in parallel can each add a migration without clashing; a migration that sorts
 * before one already applied still runs. Never edit a migration once it has been merged.
 */
import { readdirSync, readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';

const MIGRATIONS_DIR = new URL('../../migrations/', import.meta.url);

export function runMigrations(db: DatabaseSync): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const applied = new Set(
    db.prepare('SELECT name FROM schema_migrations').all().map((row) => String(row.name)),
  );
  const pending = readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.sql') && !applied.has(file))
    .sort();

  for (const file of pending) {
    const sql = readFileSync(new URL(file, MIGRATIONS_DIR), 'utf8');
    db.exec('BEGIN');
    try {
      db.exec(sql);
      // Bookkeeping timestamp only; domain time always comes from the injected Clock.
      db.prepare("INSERT INTO schema_migrations (name, applied_at) VALUES (?, datetime('now'))").run(file);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw new Error(`Migration ${file} failed: ${(error as Error).message}`);
    }
  }
}
