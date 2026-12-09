-- When a Store's Connector last fetched the Listing's price live (ISO 8601), NULL while the price
-- only came from the Baseline catalogue. Search shows it, and a Baseline import does not overwrite
-- a price fetched live within the last day (#41).
ALTER TABLE listings ADD COLUMN live_at TEXT;
