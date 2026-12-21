-- Members and their sign-ins (ADR-0012). A Member has a name unique in the Installation (compared
-- without regard to case), belongs to one Household and has an Argon2id password hash, with its
-- parameters stored in the hash string itself. An Owner is a Member with extra rights.
CREATE TABLE members (
  id INTEGER PRIMARY KEY,
  household_id INTEGER NOT NULL REFERENCES households (id),
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  is_owner INTEGER NOT NULL DEFAULT 0 CHECK (is_owner IN (0, 1)),
  -- ISO 8601, from the injected clock.
  created_at TEXT NOT NULL
);
CREATE INDEX members_of_household ON members (household_id);

-- A sign-in holds a hash of its random token, never the token: the cookie carries that.
CREATE TABLE sign_ins (
  id INTEGER PRIMARY KEY,
  member_id INTEGER NOT NULL REFERENCES members (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  -- ISO 8601, from the injected clock.
  created_at TEXT NOT NULL,
  last_used_at TEXT NOT NULL
);
CREATE INDEX sign_ins_of_member ON sign_ins (member_id);
