-- The Offers already pushed through ntfy (#31), so they are not pushed again. Offer rows are
-- replaced on every fetch, so an Offer is known by what it is on, its window and its mechanism.
CREATE TABLE pushed_offers (
  listing_id INTEGER NOT NULL REFERENCES listings (id),
  valid_from TEXT NOT NULL,
  valid_until TEXT NOT NULL,
  mechanism TEXT NOT NULL,
  -- ISO 8601, from the injected clock.
  pushed_at TEXT NOT NULL,
  PRIMARY KEY (listing_id, valid_from, valid_until, mechanism)
);
