-- The Installation activity (ADR-0016, #146): what Owners do to the Installation as a whole, and
-- what is started by hand with the commands. Seen by Owners only; nothing in it can be undone, and
-- it belongs to no Household, so deleting a Household leaves it.
CREATE TABLE installation_activity (
  id INTEGER PRIMARY KEY,
  -- ISO 8601, from the injected clock.
  at TEXT NOT NULL,
  -- Who did it. Not a foreign key: a removed Member's entries stay, with the name they had.
  -- NULL for a command run in the container.
  member_id INTEGER,
  member_name TEXT,
  kind TEXT NOT NULL,
  -- The change in plain words after the name: "allowed Dirk".
  what TEXT NOT NULL
);
