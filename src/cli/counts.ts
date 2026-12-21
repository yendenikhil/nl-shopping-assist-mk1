/**
 * Prints how many rows the main tables of the database (DATABASE_PATH) hold, to compare an old
 * installation with a new one after moving the data (docs/guide/update-and-restore.md). It opens
 * the file read-only: it writes, migrates and backs up nothing.
 *   docker compose exec app npm run counts
 */
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config.ts';

/** What is counted, and the query that counts it. */
export const COUNTS: ReadonlyArray<[label: string, sql: string]> = [
  ['items', 'SELECT COUNT(*) AS n FROM items'],
  ['trips', 'SELECT COUNT(*) AS n FROM trips'],
  ['trip items', 'SELECT COUNT(*) AS n FROM trip_items'],
  ['purchases', "SELECT COUNT(*) AS n FROM trip_items ti JOIN trips t ON t.id = ti.trip_id WHERE t.status = 'closed' AND ti.ticked_at IS NOT NULL"],
  ['products', 'SELECT COUNT(*) AS n FROM products'],
  ['listings', 'SELECT COUNT(*) AS n FROM listings'],
  ['price history', 'SELECT COUNT(*) AS n FROM price_history'],
  ['matches', 'SELECT COUNT(*) AS n FROM matches'],
  ['household pairs', 'SELECT COUNT(*) AS n FROM household_pairs'],
  ['households', 'SELECT COUNT(*) AS n FROM households'],
  ['members', 'SELECT COUNT(*) AS n FROM members'],
  ['settings', 'SELECT COUNT(*) AS n FROM settings'],
];

/** One line per count, "label: n"; a table this version of the database does not have says so. */
export function countRows(path: string): string[] {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return COUNTS.map(([label, sql]) => {
      try {
        return `${label}: ${Number((db.prepare(sql).get() as { n: number | bigint }).n)}`;
      } catch (error) {
        return `${label}: not in this database (${(error as Error).message})`;
      }
    });
  } finally {
    db.close();
  }
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file://').href) {
  if (!existsSync(config.databasePath)) {
    console.error(`No database at ${config.databasePath}`);
    process.exitCode = 1;
  } else {
    console.log(countRows(config.databasePath).join('\n'));
  }
}
