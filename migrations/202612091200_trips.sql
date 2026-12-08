-- Trips (GLOSSARY: Trip, Validation, Store list). Validating the List snapshots its Items into a
-- draft Trip; the draft's options are recomputed from current prices each time it is shown.
-- Confirming freezes each Item's assignment (Store, Listing, price) into trip_items, and the
-- Store lists are read from that.

CREATE TABLE trips (
  -- AUTOINCREMENT: a discarded draft's id is never reused, so an old link can't show another Trip.
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  -- 'draft' while being validated, 'confirmed' once Store lists exist, 'closed' after shopping (#17).
  status TEXT NOT NULL CHECK (status IN ('draft', 'confirmed', 'closed')),
  -- ISO 8601, from the injected clock.
  created_at TEXT NOT NULL,
  confirmed_at TEXT
);

CREATE TABLE trip_items (
  id INTEGER PRIMARY KEY,
  trip_id INTEGER NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items (id),
  -- The Item's quantity when the List was validated; a Trip may change it later (#23).
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  -- The assignment, frozen on confirmation. All NULL while draft, and when the Item was not matched.
  listing_id INTEGER REFERENCES listings (id),
  store TEXT REFERENCES stores (code),
  -- 'chosen' or 'fallback': which of the Item's Products is bought.
  product TEXT CHECK (product IN ('chosen', 'fallback')),
  -- Why the Item went to that Store, e.g. 'cheapest' or 'store_brand'.
  reason TEXT,
  price_cents INTEGER,
  effective_price_cents INTEGER,
  UNIQUE (trip_id, item_id)
);

CREATE INDEX trip_items_by_trip ON trip_items (trip_id, id);
