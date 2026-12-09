-- Offers (GLOSSARY: Offer) fetched by the Store Connectors, normalised to a mechanism (see
-- OfferMechanism in src/price-sources/price-source.ts). A Connector refresh replaces the Offers of
-- the Listings it refreshed; an Offer is used only between valid_from and valid_until.

CREATE TABLE offers (
  id INTEGER PRIMARY KEY,
  listing_id INTEGER NOT NULL REFERENCES listings (id) ON DELETE CASCADE,
  -- The normalised mechanism as JSON, e.g. {"kind":"n_plus_m_free","buy":1,"free":1}.
  mechanism TEXT NOT NULL,
  -- The Store's own text, shown to the shopper, e.g. '1+1 gratis'.
  description TEXT NOT NULL,
  -- First and last day (YYYY-MM-DD, Europe/Amsterdam), both inclusive.
  valid_from TEXT NOT NULL,
  valid_until TEXT NOT NULL,
  loyalty_card TEXT CHECK (loyalty_card IN ('bonuskaart', 'lidl_plus')),
  -- ISO 8601, from the injected clock.
  fetched_at TEXT NOT NULL
);

CREATE INDEX offers_by_listing ON offers (listing_id, valid_until);

-- The Offer an Item was bought under, frozen as JSON on confirmation (NULL: no Offer).
ALTER TABLE trip_items ADD COLUMN offer TEXT;
