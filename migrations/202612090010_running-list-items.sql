-- The running List (GLOSSARY: List, Item). There is one shared List (ADR-0003: no accounts),
-- so Items need no list or owner column.

CREATE TABLE items (
  id INTEGER PRIMARY KEY,
  -- 'product': a chosen Product, compared across Stores.
  -- 'store_brand': a Store brand item, tied to its Listing's Store and never compared (#13).
  kind TEXT NOT NULL CHECK (kind IN ('product', 'store_brand')),
  -- The Listing the shopper picked. Until Matching introduces Products, a Listing stands in
  -- for its Product; for a Store brand item it is the Store's own-label Listing.
  listing_id INTEGER NOT NULL REFERENCES listings (id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  -- ISO 8601, from the injected clock.
  added_at TEXT NOT NULL,
  -- Set when the Item leaves the List; the row is kept so earlier Items can rank first in
  -- autocomplete (#12).
  removed_at TEXT
);

CREATE INDEX items_on_list ON items (removed_at, added_at);
