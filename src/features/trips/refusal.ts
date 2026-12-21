/**
 * A refusal caused by another Member's change names them and the time (ADR-0016): "Anna closed this
 * Trip at 14:40". There are no locks, so a request can reach a Trip another Member has already moved on.
 */
import type { Database } from '../../db/database.ts';
import { currentHousehold, currentMember } from '../households/households.ts';

const PHRASES: Record<string, string> = {
  trip_closed: 'closed this Trip',
  trip_confirmed: 'confirmed this Trip',
  trip_back_to_draft: 'took this Trip back to draft',
};

const timeOfDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' });

/** "Anna closed this Trip at 14:40" when another Member of the Household made the Trip's latest move; else `fallback`. */
export function refusalNamingMember(db: Database, tripId: number, fallback: string): string {
  const row = db
    .prepare(
      `SELECT a.at, a.kind, a.member_id, m.name AS current_name, a.member_name
       FROM activity a LEFT JOIN members m ON m.id = a.member_id
       WHERE a.household_id = ? AND a.kind IN ('trip_closed', 'trip_confirmed', 'trip_back_to_draft')
         AND a.id IN (SELECT activity_id FROM activity_subjects WHERE subject = ?)
       ORDER BY a.id DESC LIMIT 1`,
    )
    .get(currentHousehold(), `trip:${tripId}`);
  if (!row || Number(row.member_id) === currentMember()) return fallback;
  const name = String(row.current_name ?? `${row.member_name} (removed)`);
  return `${name} ${PHRASES[String(row.kind)]} at ${timeOfDay.format(new Date(String(row.at)))}`;
}
