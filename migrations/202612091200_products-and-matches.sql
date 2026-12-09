-- Products and Matches (GLOSSARY; ADR-0002). A Product groups the Listings that Stores sell of
-- one exact good in one Pack size, at most one Listing per Store. A Match records why a Listing
-- belongs, or might belong, to a Product: linked automatically, waiting for review, or decided
-- by the user (the review queue, #15, reads and decides 'pending' Matches).

CREATE TABLE products (
  id INTEGER PRIMARY KEY,
  -- Normalised brand as the Matcher reads it from the name, e.g. 'campina'.
  brand TEXT NOT NULL,
  -- Brand, name words and attributes, without the Pack size: Products sharing it are the same
  -- good in different Pack sizes (Upsize suggestions, #20).
  good_key TEXT NOT NULL,
  -- ISO 8601, from the injected clock.
  created_at TEXT NOT NULL
);

CREATE INDEX products_by_brand ON products (brand);
CREATE INDEX products_by_good_key ON products (good_key);

-- NULL for a Store brand item's Listing: those are never matched (ADR-0002).
ALTER TABLE listings ADD COLUMN product_id INTEGER REFERENCES products (id);
-- EAN barcode when the price source knows it; sources rarely do.
ALTER TABLE listings ADD COLUMN ean TEXT;

CREATE INDEX listings_by_product ON listings (product_id);
CREATE INDEX listings_by_ean ON listings (ean) WHERE ean IS NOT NULL;

CREATE TABLE matches (
  id INTEGER PRIMARY KEY,
  listing_id INTEGER NOT NULL REFERENCES listings (id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  -- 'auto': linked by the Matcher (score above threshold, identical Pack size and attributes).
  -- 'pending': a likely Match that differs or scores below the threshold; waits for the user.
  -- 'confirmed' / 'rejected': the user's remembered decision. A rejected pair is never proposed again.
  status TEXT NOT NULL CHECK (status IN ('auto', 'pending', 'confirmed', 'rejected')),
  -- Matcher score, 0..1.
  score REAL NOT NULL,
  -- JSON array of MatchDifference (src/features/matching/matcher.ts); empty for 'auto'.
  differences TEXT NOT NULL,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  UNIQUE (listing_id, product_id)
);

CREATE INDEX matches_by_status ON matches (status);
