-- Suggestions during Validation (GLOSSARY: Upsize suggestion; #23 adds multi-buy Offer
-- suggestions). A suggestion is identified by a stable id such as 'upsize-42' (a larger Pack
-- size: Product 42). Accepting one changes only that Trip; rejecting one is remembered on the
-- Item, so it is not suggested again until reset from the Item's settings.

CREATE TABLE trip_accepted_suggestions (
  trip_id INTEGER NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items (id),
  suggestion_id TEXT NOT NULL,
  PRIMARY KEY (trip_id, item_id, suggestion_id)
);

CREATE TABLE item_rejected_suggestions (
  item_id INTEGER NOT NULL REFERENCES items (id),
  suggestion_id TEXT NOT NULL,
  -- ISO 8601, from the injected clock.
  rejected_at TEXT NOT NULL,
  PRIMARY KEY (item_id, suggestion_id)
);
