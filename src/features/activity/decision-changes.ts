/**
 * What a Match decision, a settings change or a change of "Stores we use" did, as the Activity keeps
 * it (ADR-0016): the state of the thing before and after. Undo puts `before` back; the undo's own
 * entry holds the same change turned round, so it can be undone too.
 */
import type { Clock } from '../../clock.ts';
import type { Database } from '../../db/database.ts';

/** A decision about a pair of Store product ids: 1 same, 0 not the same, null no decision. */
export interface PairChange {
  a: { store: string; id: string };
  b: { store: string; id: string };
  before: 0 | 1 | null;
  after: 0 | 1 | null;
}

export type DecisionChange =
  | { type: 'pairs'; pairs: PairChange[] }
  /** The stored value of a setting (its effective value). */
  | { type: 'setting'; key: string; before: unknown; after: unknown }
  /** The Stores the Household has chosen, allowed or not. */
  | { type: 'stores'; before: string[]; after: string[] };

export const isDecisionChange = (change: { type: string }): change is DecisionChange =>
  change.type === 'pairs' || change.type === 'setting' || change.type === 'stores';

export const pairSubject = (pair: Pick<PairChange, 'a' | 'b'>): string => `pair:${pair.a.store}:${pair.a.id}|${pair.b.store}:${pair.b.id}`;

/** The change turned round: what it was after becomes what it was before. */
export function reverseDecision(change: DecisionChange): DecisionChange {
  if (change.type === 'pairs') return { type: 'pairs', pairs: change.pairs.map((p) => ({ ...p, before: p.after, after: p.before })) };
  return { ...change, before: change.after, after: change.before } as DecisionChange;
}

/** Puts the thing back as `change.before` says. */
export function undoDecision(db: Database, _clock: Clock, household: number, change: DecisionChange): void {
  if (change.type === 'pairs') {
    for (const { a, b, before } of change.pairs) {
      if (before === null) {
        db.prepare('DELETE FROM household_pairs WHERE household_id = ? AND store_a = ? AND id_a = ? AND store_b = ? AND id_b = ?').run(household, a.store, a.id, b.store, b.id);
      } else {
        db.prepare(
          `INSERT INTO household_pairs (household_id, store_a, id_a, store_b, id_b, same) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (household_id, store_a, id_a, store_b, id_b) DO UPDATE SET same = excluded.same`,
        ).run(household, a.store, a.id, b.store, b.id, before);
      }
    }
  } else if (change.type === 'setting') {
    db.prepare('INSERT INTO settings (household_id, key, value) VALUES (?, ?, ?) ON CONFLICT (household_id, key) DO UPDATE SET value = excluded.value').run(
      household,
      change.key,
      JSON.stringify(change.before),
    );
  } else {
    db.prepare('DELETE FROM household_stores WHERE household_id = ?').run(household);
    for (const store of change.before) db.prepare('INSERT OR IGNORE INTO household_stores (household_id, store) VALUES (?, ?)').run(household, store);
  }
}
