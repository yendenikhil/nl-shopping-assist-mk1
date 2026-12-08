-- One row per successful Baseline catalogue import. A Listing the latest import did not include
-- is no longer sold by its Store, so Validation does not offer it.

CREATE TABLE baseline_imports (
  id INTEGER PRIMARY KEY,
  -- ISO 8601, from the injected clock; equals the updated_at of every Listing it included.
  imported_at TEXT NOT NULL,
  listings INTEGER NOT NULL
);
