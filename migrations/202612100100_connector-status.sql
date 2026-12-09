-- "Connector broken" (#24): a row per Store whose Connector's last request failed.
CREATE TABLE broken_connectors (
  store TEXT PRIMARY KEY REFERENCES stores(code),
  broken_since TEXT NOT NULL,
  error TEXT NOT NULL
);

-- A confirmed Trip freezes the "price from <date>" label with the price (YYYY-MM-DD, or NULL).
ALTER TABLE trip_items ADD COLUMN price_from TEXT;
