-- Invitations (ADR-0012, #134): a link that lets one person become a Member of the Household of
-- the Member who made it. Only a hash of its 256-bit token is stored. It is usable once and for 7 days.
-- When its maker is removed the Invitation goes with them.
CREATE TABLE invitations (
  id INTEGER PRIMARY KEY,
  household_id INTEGER NOT NULL REFERENCES households (id),
  created_by INTEGER NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  -- ISO 8601, from the injected clock.
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
