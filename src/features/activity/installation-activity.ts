/**
 * The Installation activity (GLOSSARY: Installation activity, ADR-0016): what Owners do to the
 * Installation as a whole (allowing Stores, Households, Members, Owner rights, reset links) and
 * what is started by hand with the commands. Only Owners see it, and nothing in it can be undone.
 * It belongs to no Household, so deleting a Household leaves it.
 */
import type { Clock } from '../../clock.ts';
import type { Database } from '../../db/database.ts';
import { requestedMember } from '../households/households.ts';

export interface InstallationEntry {
  kind: string;
  /** The change in plain words after the name: "allowed Dirk". */
  what: string;
  /** Who did it, when that is not the signed-in Member of the request. A command has no Member. */
  by?: number;
}

/** Writes an entry for the signed-in Member of the request, or for the command line outside one. Call it inside the transaction of the change. */
export function recordInstallation(db: Database, clock: Clock, entry: InstallationEntry): void {
  const member = entry.by ?? requestedMember();
  const row = member === undefined ? undefined : (db.prepare('SELECT name FROM members WHERE id = ?').get(member) as { name: string } | undefined);
  db.prepare('INSERT INTO installation_activity (at, member_id, member_name, kind, what) VALUES (?, ?, ?, ?, ?)').run(
    clock.now().toISOString(),
    row ? member! : null,
    row?.name ?? null,
    entry.kind,
    entry.what,
  );
}

/**
 * Records a refresh, Offer fetch or health check started by hand with a command. The scheduler's
 * runs of the same commands say so in `SCHEDULED_RUN` and are not what an Owner did.
 */
export function recordByHand(
  deps: { db: Database; clock: Clock },
  kind: string,
  what: string,
  env: Record<string, string | undefined> = process.env,
): void {
  if (env.SCHEDULED_RUN) return;
  recordInstallation(deps.db, deps.clock, { kind, what });
}

export interface InstallationActivityEntry {
  id: number;
  /** ISO 8601. */
  at: string;
  /** "Nik allowed Dirk"; "The command line started an Offer fetch". */
  text: string;
}

/** The newest `limit` entries, older than `before` when given, newest first. A Member's current name, or "Anna (removed)". */
export function installationActivity(db: Database, options: { limit?: number; before?: number } = {}): InstallationActivityEntry[] {
  return db
    .prepare(
      `SELECT a.id, a.at, a.what, a.member_id, a.member_name, m.name AS current_name
       FROM installation_activity a LEFT JOIN members m ON m.id = a.member_id
       WHERE a.id < ? ORDER BY a.id DESC LIMIT ?`,
    )
    .all(options.before ?? Number.MAX_SAFE_INTEGER, options.limit ?? 100)
    .map((row) => {
      const who = row.member_id === null ? 'The command line' : String(row.current_name ?? `${row.member_name} (removed)`);
      return { id: Number(row.id), at: String(row.at), text: `${who} ${String(row.what)}` };
    });
}
