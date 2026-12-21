/**
 * Backs up the database (DATABASE_PATH) and exits, printing where the backup is; with code 1 when
 * it could not be made. It is run by hand before anything risky (the app also backs up by itself before it
 * migrates), and it needs no installed package and migrates nothing. Restoring one: docs/guide/update-and-restore.md.
 *   node src/cli/backup.ts
 */
import { systemClock } from '../clock.ts';
import { config } from '../config.ts';
import { backupDatabase } from '../db/backup.ts';

try {
  const backup = backupDatabase(config.databasePath, systemClock.now());
  console.log(backup ? `Database backed up to ${backup}` : `No database at ${config.databasePath} yet: nothing to back up`);
} catch (error) {
  console.error(`Backup failed: ${(error as Error).message}`);
  process.exitCode = 1;
}
