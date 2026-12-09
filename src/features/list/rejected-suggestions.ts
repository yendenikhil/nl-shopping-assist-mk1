/**
 * Remembered rejections of suggestions (GLOSSARY: Upsize suggestion). Rejecting a suggestion
 * during Validation is remembered on the Item, so the same suggestion (same id, e.g.
 * `upsize-42`) is not made again every week. The Item's settings can reset them.
 */
import type { Clock } from '../../clock.ts';
import type { Database } from '../../db/database.ts';

export function rememberRejectedSuggestion(db: Database, clock: Clock, itemId: number, suggestionId: string): void {
  db.prepare(
    `INSERT INTO item_rejected_suggestions (item_id, suggestion_id, rejected_at) VALUES (?, ?, ?)
     ON CONFLICT (item_id, suggestion_id) DO NOTHING`,
  ).run(itemId, suggestionId, clock.now().toISOString());
}

/** The ids of the suggestions the shopper rejected for this Item. */
export function rejectedSuggestions(db: Database, itemId: number): Set<string> {
  const rows = db.prepare('SELECT suggestion_id FROM item_rejected_suggestions WHERE item_id = ?').all(itemId);
  return new Set(rows.map((row) => String(row.suggestion_id)));
}

/** Forgets every rejection remembered on the Item, so its suggestions can come back. */
export function resetRejectedSuggestions(db: Database, itemId: number): void {
  db.prepare('DELETE FROM item_rejected_suggestions WHERE item_id = ?').run(itemId);
}
