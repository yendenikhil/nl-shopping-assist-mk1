-- Households (ADR-0011): the List, its rejected suggestions, Trips and purchases belong to one
-- Household. What the Stores give (Listings, prices, Price history, Offers) stays shared.
-- The existing household becomes Household 1 with a placeholder name. The Trip's own tables
-- (trip_items, accepted suggestions, rejections, excluded Stores) and the purchase record follow
-- their Trip; the Items they name are the same Household's.
CREATE TABLE households (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL
);

INSERT INTO households (id, name) VALUES (1, 'Our household');

-- Rebuilt rather than altered, so the Household is required: no default that could hide a missing one.
CREATE TABLE items_new (
  id INTEGER PRIMARY KEY,
  household_id INTEGER NOT NULL REFERENCES households (id),
  -- 'product': a chosen Product, compared across Stores.
  -- 'store_brand': a Store brand item, tied to its Listing's Store and never compared (#13).
  kind TEXT NOT NULL CHECK (kind IN ('product', 'store_brand')),
  -- The Listing the shopper picked; for a Store brand item it is the Store's own-label Listing.
  listing_id INTEGER NOT NULL REFERENCES listings (id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  -- ISO 8601, from the injected clock.
  added_at TEXT NOT NULL,
  -- Set when the Item leaves the List; the row is kept so earlier Items can rank first in
  -- autocomplete (#12).
  removed_at TEXT,
  fallback_listing_id INTEGER REFERENCES listings (id),
  picked INTEGER NOT NULL DEFAULT 1 CHECK (picked IN (0, 1))
);

INSERT INTO items_new (id, household_id, kind, listing_id, quantity, added_at, removed_at, fallback_listing_id, picked)
  SELECT id, 1, kind, listing_id, quantity, added_at, removed_at, fallback_listing_id, picked FROM items;

DROP TABLE items;
ALTER TABLE items_new RENAME TO items;
CREATE INDEX items_on_list ON items (household_id, removed_at, added_at);

CREATE TABLE trips_new (
  -- AUTOINCREMENT: a discarded draft's id is never reused, so an old link can't show another Trip.
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  household_id INTEGER NOT NULL REFERENCES households (id),
  -- 'draft' while being validated, 'confirmed' once Store lists exist, 'closed' after shopping (#17).
  status TEXT NOT NULL CHECK (status IN ('draft', 'confirmed', 'closed')),
  -- ISO 8601, from the injected clock.
  created_at TEXT NOT NULL,
  confirmed_at TEXT,
  closed_at TEXT
);

INSERT INTO trips_new (id, household_id, status, created_at, confirmed_at, closed_at)
  SELECT id, 1, status, created_at, confirmed_at, closed_at FROM trips;

-- AUTOINCREMENT keeps its counter in sqlite_sequence: carry it over so no old Trip id comes back.
DELETE FROM sqlite_sequence WHERE name = 'trips_new';
INSERT INTO sqlite_sequence (name, seq) SELECT 'trips_new', seq FROM sqlite_sequence WHERE name = 'trips';
DROP TABLE trips;
ALTER TABLE trips_new RENAME TO trips;

CREATE TABLE item_rejected_suggestions_new (
  household_id INTEGER NOT NULL REFERENCES households (id),
  item_id INTEGER NOT NULL REFERENCES items (id),
  suggestion_id TEXT NOT NULL,
  -- ISO 8601, from the injected clock.
  rejected_at TEXT NOT NULL,
  PRIMARY KEY (item_id, suggestion_id)
);

INSERT INTO item_rejected_suggestions_new (household_id, item_id, suggestion_id, rejected_at)
  SELECT 1, item_id, suggestion_id, rejected_at FROM item_rejected_suggestions;

DROP TABLE item_rejected_suggestions;
ALTER TABLE item_rejected_suggestions_new RENAME TO item_rejected_suggestions;
