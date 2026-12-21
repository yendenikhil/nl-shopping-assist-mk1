-- The ntfy server is the Installation's, set by an Owner (ADR-0013); a Household sets only its topic.
-- Household 1's server moves up. A topic with no server was a push that was off: it stays off, so
-- the topic goes, rather than start pushing to the default server.
CREATE TABLE installation_settings (
  key TEXT PRIMARY KEY,
  -- JSON, like `settings.value`.
  value TEXT NOT NULL
);

INSERT INTO installation_settings (key, value)
  SELECT 'ntfyServer', value FROM settings WHERE household_id = 1 AND key = 'ntfyServerUrl' AND value <> '""';

DELETE FROM settings
  WHERE key = 'ntfyTopic' AND household_id = 1
    AND NOT EXISTS (SELECT 1 FROM installation_settings WHERE key = 'ntfyServer');

DELETE FROM settings WHERE key = 'ntfyServerUrl';
