/**
 * Remembered rejections of suggestions (GLOSSARY: Upsize suggestion). Rejecting a suggestion
 * during Validation is remembered on the Item, so the same suggestion (same id, e.g.
 * `upsize-42` or `multibuy-2`) is not made again every week. The Item's settings can reset them.
 *
 * A bought Item leaves the List, and putting the same Product on it again next week makes a new
 * Item row. So a rejection counts for every Item, past or present, of the same chosen Listing.
 */
import type { Clock } from '../../clock.ts';
import type { Database } from '../../db/database.ts';

export function rememberRejectedSuggestion(db: Database, clock: Clock, itemId: number, suggestionId: string): void {
  db.prepare(
    `INSERT INTO item_rejected_suggestions (household_id, item_id, suggestion_id, rejected_at)
     SELECT household_id, id, ?, ? FROM items WHERE id = ?
     ON CONFLICT (item_id, suggestion_id) DO NOTHING`,
  ).run(suggestionId, clock.now().toISOString(), itemId);
}

/** Every Item row of the same Household, past or present, for the same chosen Listing as this one. */
const SAME_ITEM_ROWS =
  'SELECT id FROM items WHERE listing_id = (SELECT listing_id FROM items WHERE id = ?) AND household_id = (SELECT household_id FROM items WHERE id = ?)';

/** The ids of the suggestions the shopper rejected for this Item. */
export function rejectedSuggestions(db: Database, itemId: number): Set<string> {
  const rows = db
    .prepare(`SELECT suggestion_id FROM item_rejected_suggestions WHERE item_id IN (${SAME_ITEM_ROWS})`)
    .all(itemId, itemId);
  return new Set(rows.map((row) => String(row.suggestion_id)));
}

/** Forgets every rejection remembered on the Item, so its suggestions can come back. */
export function resetRejectedSuggestions(db: Database, itemId: number): void {
  db.prepare(`DELETE FROM item_rejected_suggestions WHERE item_id IN (${SAME_ITEM_ROWS})`).run(itemId, itemId);
}

/**
 * Moves what was rejected for the Item's current chosen Listing onto the Item, before its chosen
 * Listing changes (a swap to another variant). Rejections name the suggested Product, so they
 * still mean what they said; without this they would be lost with the old Listing.
 */
export function carryRejectedSuggestions(db: Database, clock: Clock, fromItemId: number, toItemId: number): void {
  for (const suggestionId of rejectedSuggestions(db, fromItemId)) rememberRejectedSuggestion(db, clock, toItemId, suggestionId);
}
