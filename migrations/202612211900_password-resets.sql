-- Reset links (ADR-0012, #136): usable once, for 24 hours. Like a sign-in, a row holds a hash of
-- the random token, never the token.
CREATE TABLE password_resets (
  id INTEGER PRIMARY KEY,
  member_id INTEGER NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  -- ISO 8601, from the injected clock.
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX password_resets_of_member ON password_resets (member_id);
