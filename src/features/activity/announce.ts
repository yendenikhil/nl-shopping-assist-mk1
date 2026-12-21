/** Tells the undo bar which entry a change wrote: the `X-Activity-Entry` header (ADR-0016). A change that wrote none has no header. */
import type { Context } from 'hono';
import type { Database } from '../../db/database.ts';
import { currentHousehold, currentMember } from '../households/households.ts';
import { latestEntryOf } from './activity.ts';

/** Sets the header when the signed-in Member has written an entry since `before` (their `latestEntryOf`). */
export function announce(c: Context, db: Database, before: number): void {
  const now = latestEntryOf(db, currentHousehold(), currentMember());
  if (now > before) c.header('X-Activity-Entry', String(now));
}

/** Runs the change and announces the entry it wrote, if any. */
export function announcing<T>(c: Context, db: Database, work: () => T): T {
  const before = latestEntryOf(db, currentHousehold(), currentMember());
  const result = work();
  announce(c, db, before);
  return result;
}
