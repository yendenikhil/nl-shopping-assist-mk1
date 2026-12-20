/**
 * A copy of the database to go back to (#81), made while the app may be running. Never through
 * `openDatabase()`: that migrates, and the copy is for the version that ran before.
 */
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Writes the database at `path`, as one consistent file, into `backups/` beside it and returns
 * that file's path; undefined when there is no database yet. Throws, leaving no file behind, when
 * it cannot.
 */
export function backupDatabase(path: string, at: Date, label?: string): string | undefined {
  if (!existsSync(path)) return undefined;
  const extension = extname(path);
  const name = `${basename(path, extension)}-${label ? `${label}-` : ''}${at.toISOString().replace(/[:.]/g, '-')}${extension}`;
  const target = resolve(join(dirname(path), 'backups', name));
  // Under another name until it is complete.
  const partial = `${target}.partial`;
  mkdirSync(dirname(target), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout = 30000');
    db.prepare('VACUUM INTO ?').run(partial);
    renameSync(partial, target);
    return target;
  } finally {
    rmSync(partial, { force: true });
    db.close();
  }
}

/** Deletes all but the newest `keep` automatic (`-before-migration-`) backups in `backups/` beside the database; those made by hand stay. */
export function pruneAutomaticBackups(databaseDir: string, keep: number): void {
  const dir = join(databaseDir, 'backups');
  const automatic = readdirSync(dir)
    .filter((file) => file.includes('-before-migration-') && !file.endsWith('.partial'))
    .sort();
  for (const file of automatic.slice(0, Math.max(0, automatic.length - keep))) rmSync(join(dir, file), { force: true });
}
