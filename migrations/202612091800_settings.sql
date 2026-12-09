-- Settings (#18): the household's preferences, one row per setting changed from its default.
-- Values are JSON, so later settings (Home branch #27, ntfy #31) need no migration of their own.
-- Defaults and validation live in src/features/settings/settings.ts.
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
