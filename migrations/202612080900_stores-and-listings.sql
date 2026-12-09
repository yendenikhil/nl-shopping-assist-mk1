-- Stores in scope (GLOSSARY: Store) and their Listings from the Baseline catalogue / Connectors.

CREATE TABLE stores (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL
);

INSERT INTO stores (code, name) VALUES
  ('ah', 'AH'),
  ('jumbo', 'Jumbo'),
  ('lidl', 'Lidl'),
  ('dirk', 'Dirk'),
  ('vomar', 'Vomar');

CREATE TABLE listings (
  id INTEGER PRIMARY KEY,
  store TEXT NOT NULL REFERENCES stores (code),
  store_listing_id TEXT NOT NULL,
  name TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  size_text TEXT NOT NULL,
  url TEXT NOT NULL,
  -- Lower-cased, accent-free name used by search.
  search_text TEXT NOT NULL,
  -- When the price was last seen (ISO 8601, from the injected clock).
  updated_at TEXT NOT NULL,
  UNIQUE (store, store_listing_id)
);
