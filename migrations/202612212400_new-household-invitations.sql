-- An Owner's Invitation to a new Household (#135, ADR-0012): it has no Household yet, which the one
-- who uses it makes. SQLite cannot drop NOT NULL, so the table is rebuilt; nothing refers to it.
CREATE TABLE invitations_new (
  id INTEGER PRIMARY KEY,
  -- NULL: the Invitation makes a new Household.
  household_id INTEGER REFERENCES households (id),
  created_by INTEGER NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  -- ISO 8601, from the injected clock.
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
INSERT INTO invitations_new SELECT id, household_id, created_by, token_hash, created_at, expires_at, used_at FROM invitations;
DROP TABLE invitations;
ALTER TABLE invitations_new RENAME TO invitations;
