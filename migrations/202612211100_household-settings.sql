-- Settings and the record of pushed Offers belong to a Household (ADR-0011): the five settings
-- (move threshold, Store cap, Home branches, ntfy server and topic) and which Offers were pushed
-- to its topic. Whatever the existing household had set becomes Household 1's.
-- Rebuilt rather than altered, so the Household is required and part of each key.
CREATE TABLE settings_new (
  household_id INTEGER NOT NULL REFERENCES households (id),
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (household_id, key)
);

INSERT INTO settings_new (household_id, key, value) SELECT 1, key, value FROM settings;

DROP TABLE settings;
ALTER TABLE settings_new RENAME TO settings;

CREATE TABLE pushed_offers_new (
  household_id INTEGER NOT NULL REFERENCES households (id),
  listing_id INTEGER NOT NULL REFERENCES listings (id),
  valid_from TEXT NOT NULL,
  valid_until TEXT NOT NULL,
  mechanism TEXT NOT NULL,
  -- ISO 8601, from the injected clock.
  pushed_at TEXT NOT NULL,
  PRIMARY KEY (household_id, listing_id, valid_from, valid_until, mechanism)
);

INSERT INTO pushed_offers_new (household_id, listing_id, valid_from, valid_until, mechanism, pushed_at)
  SELECT 1, listing_id, valid_from, valid_until, mechanism, pushed_at FROM pushed_offers;

DROP TABLE pushed_offers;
ALTER TABLE pushed_offers_new RENAME TO pushed_offers;
