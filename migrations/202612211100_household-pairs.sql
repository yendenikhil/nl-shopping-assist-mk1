-- A Household's Match decisions (ADR-0011, #89): pairs of Store product ids, so that merging
-- Products can no longer lose them. "same": the shopper confirmed or linked the two Listings;
-- not "same": the shopper rejected or unlinked them. Nothing reads the pairs yet.
CREATE TABLE household_pairs (
  household_id INTEGER NOT NULL REFERENCES households (id),
  -- The pair is stored once, the smaller (store, store_listing_id) first.
  store_a TEXT NOT NULL,
  id_a TEXT NOT NULL,
  store_b TEXT NOT NULL,
  id_b TEXT NOT NULL,
  -- 1: the same Product; 0: not the same.
  same INTEGER NOT NULL CHECK (same IN (0, 1)),
  CHECK (store_a < store_b OR (store_a = store_b AND id_a < id_b)),
  PRIMARY KEY (household_id, store_a, id_a, store_b, id_b)
);

-- Household 1's confirmed (L, P): "same" between L and every other Listing in P.
INSERT OR IGNORE INTO household_pairs (household_id, store_a, id_a, store_b, id_b, same)
  SELECT 1,
    CASE WHEN l.store < o.store OR (l.store = o.store AND l.store_listing_id < o.store_listing_id) THEN l.store ELSE o.store END,
    CASE WHEN l.store < o.store OR (l.store = o.store AND l.store_listing_id < o.store_listing_id) THEN l.store_listing_id ELSE o.store_listing_id END,
    CASE WHEN l.store < o.store OR (l.store = o.store AND l.store_listing_id < o.store_listing_id) THEN o.store ELSE l.store END,
    CASE WHEN l.store < o.store OR (l.store = o.store AND l.store_listing_id < o.store_listing_id) THEN o.store_listing_id ELSE l.store_listing_id END,
    1
  FROM matches m
  JOIN listings l ON l.id = m.listing_id
  JOIN listings o ON o.product_id = m.product_id AND o.id <> l.id
  WHERE m.status = 'confirmed';

-- Rejected (L, P): "not same" between L and every Listing in P. A rejection is the later word,
-- so it wins over a "same" for the same pair.
INSERT OR REPLACE INTO household_pairs (household_id, store_a, id_a, store_b, id_b, same)
  SELECT 1,
    CASE WHEN l.store < o.store OR (l.store = o.store AND l.store_listing_id < o.store_listing_id) THEN l.store ELSE o.store END,
    CASE WHEN l.store < o.store OR (l.store = o.store AND l.store_listing_id < o.store_listing_id) THEN l.store_listing_id ELSE o.store_listing_id END,
    CASE WHEN l.store < o.store OR (l.store = o.store AND l.store_listing_id < o.store_listing_id) THEN o.store ELSE l.store END,
    CASE WHEN l.store < o.store OR (l.store = o.store AND l.store_listing_id < o.store_listing_id) THEN o.store_listing_id ELSE l.store_listing_id END,
    0
  FROM matches m
  JOIN listings l ON l.id = m.listing_id
  JOIN listings o ON o.product_id = m.product_id AND o.id <> l.id
  WHERE m.status = 'rejected';
