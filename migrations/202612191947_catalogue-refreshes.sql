-- The Catalogue refresh (#75): each Store's whole range, fetched from the Store itself.

-- One row per attempt at a Store's refresh: when, and either how many Listings it brought or why it
-- failed. The latest success says which Listings the Store sells now.
CREATE TABLE catalogue_refreshes (
  id INTEGER PRIMARY KEY,
  store TEXT NOT NULL REFERENCES stores (code),
  -- When the attempt began (ISO 8601, from the injected clock). On success it equals the updated_at
  -- of every Listing it brought, except one a Connector fetched live while it ran.
  attempted_at TEXT NOT NULL,
  listings INTEGER,
  -- Why it failed: 'blocked' (the Store refused us), 'network' (worth retrying) or 'other'.
  error_kind TEXT CHECK (error_kind IN ('blocked', 'network', 'other')),
  error TEXT,
  CHECK ((listings IS NULL) = (error IS NOT NULL) AND (error IS NULL) = (error_kind IS NULL))
);

-- When a Catalogue refresh last gave the Listing its price (ISO 8601). A price fetched live before
-- that has been replaced, so it is no longer shown as live.
ALTER TABLE listings ADD COLUMN refreshed_at TEXT;

-- When a Catalogue refresh last found the Store selling the Listing without giving a price
-- (ISO 8601). The Listing keeps its price and that price's date, and counts as sold.
ALTER TABLE listings ADD COLUMN unpriced_at TEXT;
