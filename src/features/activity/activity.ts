/**
 * A Household's Activity (GLOSSARY: Activity, ADR-0016): one entry for each change a Member makes,
 * written in the same transaction as the change. An entry names the Member, the time, the kind of
 * change, what it changed (its subjects, `item:<id>`) and what it was before (its `changes`, which
 * the feature that wrote it knows how to apply backwards).
 *
 * An entry can be undone while nothing has changed its subjects since: no later entry of the
 * Household shares a subject with it. Features that write entries name their subjects the same way,
 * so a change from one area (a tick on the Trip) stops an undo from another (the List).
 */
import type { Clock } from '../../clock.ts';
import type { Database } from '../../db/database.ts';
import { currentHousehold, currentMember, noteUndoableEntry } from '../households/households.ts';

export interface NewEntry {
  kind: string;
  /** The change in plain words after the Member's name: "removed Melk". */
  what: string;
  /** What changed and what it was before; the writer's own shape. */
  changes: unknown;
  subjects: readonly string[];
  /** False for a change that cannot be undone. */
  undoable?: boolean;
  /** Who made it, when that is not the signed-in Member of the request (a Member who has just joined). */
  by?: { household: number; member: number };
}

/** Writes the entry for the signed-in Member of the request, and returns its id. Call it inside the transaction of the change. */
export function recordActivity(db: Database, clock: Clock, entry: NewEntry): number {
  const household = entry.by?.household ?? currentHousehold();
  const member = entry.by?.member ?? currentMember();
  const row = db.prepare('SELECT name FROM members WHERE id = ?').get(member) as { name: string } | undefined;
  const { lastInsertRowid } = db
    .prepare('INSERT INTO activity (household_id, member_id, member_name, at, kind, what, changes, undoable) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(household, member, row?.name ?? 'Someone', clock.now().toISOString(), entry.kind, entry.what, JSON.stringify(entry.changes), entry.undoable === false ? 0 : 1);
  const id = Number(lastInsertRowid);
  const subject = db.prepare('INSERT OR IGNORE INTO activity_subjects (activity_id, subject) VALUES (?, ?)');
  for (const name of entry.subjects) subject.run(id, name);
  if (entry.undoable !== false) noteUndoableEntry(id);
  return id;
}

/** A Member's name as the Trip shows it: the current name, "Anna (removed)" for a Member who has gone, null for no one. */
export function memberLabel(db: Database, member: number | null): string | null {
  if (member === null) return null;
  const current = db.prepare('SELECT name FROM members WHERE id = ?').get(member);
  if (current) return String(current.name);
  const was = db.prepare('SELECT member_name FROM activity WHERE member_id = ? ORDER BY id DESC LIMIT 1').get(member);
  return `${was ? String(was.member_name) : 'Someone'} (removed)`;
}

/** An entry as the Activity page shows it. */
export interface ActivityEntry {
  id: number;
  /** ISO 8601. */
  at: string;
  /** The Member's current name, or "Anna (removed)" with the name they had. */
  member: string;
  /** Whether it is the signed-in Member's own. */
  mine: boolean;
  kind: string;
  /** "Nik removed Melk". */
  text: string;
  /** "Removed Melk": for the undo bar. */
  short: string;
  /** An undo of it was made. */
  undone: boolean;
  /** Something has changed what it changed since. */
  changedSince: { by: string; at: string } | null;
  /** Undo is offered: it can be undone, it was not undone and nothing has changed since. */
  canUndo: boolean;
  /** What it changed (`item:<id>`, `trip-item:<trip>:<item>`): a page highlights the rows of another Member's change. */
  subjects: string[];
}

/** A stored entry with what undo needs. */
export interface StoredEntry extends ActivityEntry {
  undoable: boolean;
  changes: unknown;
}

const SELECT = `SELECT a.id, a.at, a.kind, a.what, a.changes, a.undoable, a.undone_by, a.member_id, m.name AS current_name, a.member_name
  FROM activity a LEFT JOIN members m ON m.id = a.member_id`;

/** The Household's entries, newest first: at most `limit`, older than `before` and newer than `after` when given. */
export function activityOf(db: Database, household: number, member: number, options: { limit?: number; before?: number; after?: number } = {}): StoredEntry[] {
  const rows = db
    .prepare(`${SELECT} WHERE a.household_id = ? AND a.id < ? AND a.id > ? ORDER BY a.id DESC LIMIT ?`)
    .all(household, options.before ?? Number.MAX_SAFE_INTEGER, options.after ?? 0, options.limit ?? 100);
  return rows.map((row) => toEntry(db, household, member, row));
}

/** One entry of the Household, or undefined. */
export function findEntry(db: Database, household: number, member: number, id: number): StoredEntry | undefined {
  const row = db.prepare(`${SELECT} WHERE a.household_id = ? AND a.id = ?`).get(household, id);
  return row && toEntry(db, household, member, row);
}

/** What the entry changed, as `item:<id>` and the like. */
export function subjectsOfEntry(db: Database, id: number): string[] {
  return db
    .prepare('SELECT subject FROM activity_subjects WHERE activity_id = ? ORDER BY subject')
    .all(id)
    .map((row) => String(row.subject));
}

/** The id of the newest entry of the Household, or 0: the page's change counter. */
export function latestEntryId(db: Database, household: number): number {
  const row = db.prepare('SELECT MAX(id) AS id FROM activity WHERE household_id = ?').get(household);
  return Number(row?.id ?? 0);
}

/** The id of the newest entry the Member made, or 0: a route compares it before and after a change to tell the undo bar which entry the change wrote. */
export function latestEntryOf(db: Database, household: number, member: number): number {
  const row = db.prepare('SELECT MAX(id) AS id FROM activity WHERE household_id = ? AND member_id = ?').get(household, member);
  return Number(row?.id ?? 0);
}

/** Marks the entry as undone by another (the entry that made the undo). */
export function markUndone(db: Database, id: number, by: number): void {
  db.prepare('UPDATE activity SET undone_by = ? WHERE id = ?').run(by, id);
}

function toEntry(db: Database, household: number, member: number, row: Record<string, unknown>): StoredEntry {
  const id = Number(row.id);
  const name = (row.current_name ?? `${row.member_name} (removed)`) as string;
  const what = String(row.what);
  const undone = row.undone_by !== null;
  const later = db
    .prepare(
      `SELECT a.at, m.name AS current_name, a.member_name FROM activity a LEFT JOIN members m ON m.id = a.member_id
       WHERE a.household_id = ? AND a.id > ? AND a.id IN
         (SELECT s2.activity_id FROM activity_subjects s1 JOIN activity_subjects s2 ON s2.subject = s1.subject WHERE s1.activity_id = ?)
       ORDER BY a.id DESC LIMIT 1`,
    )
    .get(household, id, id);
  const changedSince = !undone && later ? { by: String(later.current_name ?? `${later.member_name} (removed)`), at: String(later.at) } : null;
  const undoable = row.undoable === 1;
  return {
    id,
    at: String(row.at),
    member: name,
    mine: Number(row.member_id) === member,
    kind: String(row.kind),
    text: `${name} ${what}`,
    short: what.charAt(0).toUpperCase() + what.slice(1),
    undone,
    changedSince,
    canUndo: undoable && !undone && !changedSince,
    subjects: subjectsOfEntry(db, id),
    undoable,
    changes: JSON.parse(String(row.changes)),
  };
}
