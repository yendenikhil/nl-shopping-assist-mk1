-- What the daily update check (#140, ADR-0015) last read from GitHub, and whether it is on. One row
-- for the whole Installation. Each answer is kept until a newer good one replaces it.
CREATE TABLE update_check (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  -- The Owner's switch in Settings; on by default.
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  -- The latest stable release: its tag (vX.Y.Z) and the page that tells about it.
  latest_tag TEXT,
  latest_url TEXT,
  -- The notices that passed validation, as JSON (src/features/updates/notices.ts).
  notices TEXT,
  -- ISO 8601, from the injected clock: when each was last read.
  release_read_at TEXT,
  notices_read_at TEXT
);
INSERT INTO update_check (id) VALUES (1);
