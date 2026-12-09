-- Shopping a Trip (#17): Items are ticked off its Store lists, and closing the Trip returns every
-- unticked Item to the List. A closed Trip and its ticked Items are the household's purchase
-- record: "what was bought, when" is every trip_items row with ticked_at set whose Trip is
-- 'closed' (see src/features/trips/purchases.ts, which #30 reads for automatic Watches).

-- ISO 8601, from the injected clock: when the Trip was closed after shopping.
ALTER TABLE trips ADD COLUMN closed_at TEXT;

-- ISO 8601, from the injected clock: when the Item was ticked off its Store list; NULL while unticked.
ALTER TABLE trip_items ADD COLUMN ticked_at TEXT;

-- Purchases of one Product over time (by Listing, then by time), for #30.
CREATE INDEX trip_items_ticked ON trip_items (listing_id, ticked_at) WHERE ticked_at IS NOT NULL;
