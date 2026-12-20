-- What the Installation has asked each Store (ADR-0010): one row per Store, shared by the server,
-- the scheduler's jobs and the commands, which run as separate processes on this database.
CREATE TABLE store_requests (
  store TEXT PRIMARY KEY REFERENCES stores (code),
  -- When the latest request to the Store started, in ms since the epoch: the 1 s pace is kept from it.
  last_request_ms INTEGER NOT NULL,
  -- The calendar day (Europe/Amsterdam, YYYY-MM-DD) the count belongs to, and the requests made that day.
  day TEXT NOT NULL,
  requests INTEGER NOT NULL
);
