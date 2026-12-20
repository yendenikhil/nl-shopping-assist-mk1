/**
 * Only one Catalogue refresh of a Store runs at a time, whichever process asks: the server, the
 * scheduler and the update script each run their own (#81). The lock is an exclusive transaction
 * on a small SQLite file per Store beside the database. The operating system drops it with the
 * process, so a refresh that is killed leaves nothing to clear up.
 */
import { DatabaseSync } from 'node:sqlite';
import type { Database } from '../../db/database.ts';
import type { StoreCode } from '../../stores.ts';

/** How long to wait out another process that only looks whether the Store is being refreshed. */
const LOOK_MS = 200;

/** The locks of an in-memory database, which no other process can open. */
const inMemory = new WeakMap<Database, Set<StoreCode>>();

/** Takes the Store's refresh lock and returns how to release it; undefined while another run has it. */
export function lockStoreRefresh(db: Database, store: StoreCode): (() => void) | undefined {
  const { file } = db.prepare('PRAGMA database_list').get() as { file: string };
  if (!file) return lockInMemory(db, store);

  const lock = new DatabaseSync(`${file}.refresh-${store}.lock`);
  try {
    lock.exec(`PRAGMA busy_timeout = ${LOOK_MS}`);
    lock.exec('BEGIN EXCLUSIVE');
  } catch (error) {
    lock.close();
    // SQLITE_BUSY: someone else holds it.
    if ((error as { errcode?: number }).errcode === 5) return undefined;
    throw error;
  }
  // Closing ends the transaction.
  return () => lock.close();
}

function lockInMemory(db: Database, store: StoreCode): (() => void) | undefined {
  const held = inMemory.get(db) ?? new Set<StoreCode>();
  inMemory.set(db, held);
  if (held.has(store)) return undefined;
  held.add(store);
  return () => {
    held.delete(store);
  };
}
