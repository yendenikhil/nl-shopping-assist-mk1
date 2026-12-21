-- The Household's Activity (ADR-0016): one entry for each change a Member makes, written in the
-- same transaction as the change, with what it was before so it can be undone. Kept as long as the
-- Household exists.
CREATE TABLE activity (
  id INTEGER PRIMARY KEY,
  household_id INTEGER NOT NULL REFERENCES households (id),
  -- The Member who made the change. Not a foreign key: a removed Member's entries stay, and show
  -- the name they had ("Anna (removed)").
  member_id INTEGER NOT NULL,
  member_name TEXT NOT NULL,
  -- ISO 8601, from the injected clock.
  at TEXT NOT NULL,
  -- The kind of change ('item_added', 'quantity_changed', …).
  kind TEXT NOT NULL,
  -- The change in plain words after the Member's name: "removed Melk".
  what TEXT NOT NULL,
  -- JSON: what each thing was before and became, for undo.
  changes TEXT NOT NULL,
  undoable INTEGER NOT NULL DEFAULT 1 CHECK (undoable IN (0, 1)),
  -- The entry that undid this one.
  undone_by INTEGER REFERENCES activity (id)
);
CREATE INDEX activity_of_household ON activity (household_id, id);

-- What an entry changed, as 'item:<id>' and the like. An entry can be undone while no later entry
-- of the Household has a subject in common with it.
CREATE TABLE activity_subjects (
  activity_id INTEGER NOT NULL REFERENCES activity (id),
  subject TEXT NOT NULL,
  PRIMARY KEY (activity_id, subject)
);
CREATE INDEX activity_by_subject ON activity_subjects (subject, activity_id);
