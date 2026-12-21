-- How the Installation holds back when a Store refuses (ADR-0010), and when nobody opens the app.
-- One row per Store that has ever been blocked.
CREATE TABLE store_blocks (
  store TEXT PRIMARY KEY REFERENCES stores (code),
  -- The first Block of the current spell, null when the Store is not blocked (ISO 8601).
  blocked_since TEXT,
  -- The latest health check made while blocked (ISO 8601): the next is at least 24 hours later.
  last_health_check_at TEXT,
  -- Weekly Catalogue refreshes the Store blocked in a row; a successful refresh resets it.
  blocked_refreshes INTEGER NOT NULL DEFAULT 0,
  -- A lasting block: the Store is no longer allowed, until the Owner allows it again.
  lasting_since TEXT,
  lasting_reason TEXT
);

-- The latest Offer fetch outcome per Store: a retry asks only the Stores that failed on the network.
CREATE TABLE offer_fetches (
  store TEXT PRIMARY KEY REFERENCES stores (code),
  -- The calendar day (Europe/Amsterdam, YYYY-MM-DD) of the fetch.
  day TEXT NOT NULL,
  -- Null when it succeeded, otherwise 'blocked', 'network' or 'other'.
  error_kind TEXT
);

-- When someone last opened the app: after 4 weeks the weekly refresh pauses. A single row,
-- starting at the upgrade.
CREATE TABLE app_opened (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  opened_at TEXT NOT NULL
);
INSERT INTO app_opened (id, opened_at) VALUES (1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
