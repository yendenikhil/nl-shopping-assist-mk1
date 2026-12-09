-- Watches (GLOSSARY: Watch). Only what the shopper decided by hand is stored: watched = 1
-- watches a Product, 0 turns its Watch off, including an automatic one. Automatic Watches are
-- not stored; they follow from the purchase record. Keyed on a Listing of the Product, not on
-- the Item (a bought Item leaves the List) or the Product (confirming a Match can delete one).

CREATE TABLE watches (
  listing_id INTEGER PRIMARY KEY REFERENCES listings (id),
  watched INTEGER NOT NULL CHECK (watched IN (0, 1)),
  -- ISO 8601, from the injected clock.
  decided_at TEXT NOT NULL
);
