-- Trip-scoped choices made during Validation (#19). They belong to one Trip only, so the next
-- Validation starts without them. The comparison engine drops these options when it replans.

-- An option the shopper rejected for one Item: that Listing is not offered for it on this Trip.
CREATE TABLE trip_rejected_options (
  trip_id INTEGER NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES items (id),
  listing_id INTEGER NOT NULL REFERENCES listings (id),
  PRIMARY KEY (trip_id, item_id, listing_id)
);

-- A Store the shopper excluded for this Trip: no Item is bought there.
CREATE TABLE trip_excluded_stores (
  trip_id INTEGER NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
  store TEXT NOT NULL REFERENCES stores (code),
  PRIMARY KEY (trip_id, store)
);
