-- Price history (GLOSSARY): one point per Listing per day. Re-importing on the same day
-- overwrites that day's point instead of adding one, so imports stay idempotent.

CREATE TABLE price_history (
  listing_id INTEGER NOT NULL REFERENCES listings (id) ON DELETE CASCADE,
  -- Calendar day in Europe/Amsterdam (YYYY-MM-DD), from the injected clock.
  price_date TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  -- When this price was seen (ISO 8601).
  recorded_at TEXT NOT NULL,
  PRIMARY KEY (listing_id, price_date)
);
