-- Offer folders (GLOSSARY: Offer folder, #58). A Store's whole week of Offers is stored in the
-- same table as the Offers of the household's Listings, distinguished by `source`:
--   'listing'  fetched for a Listing the household refreshes; always has a listing_id.
--   'folder'   from the Store's Offer folder; replaced as a whole per Store on each folder fetch.
-- A folder Offer on a product the catalogue does not have yet has no listing_id; it keeps the
-- Store's own id, name and link, and attaches (listing_id set) once a Listing with that
-- (store, store_listing_id) exists. A group Offer has no store_listing_id and never attaches.
-- listing_id becomes nullable and mechanism too (a group's text may not be a mechanism), which
-- SQLite only allows by rebuilding the table.

CREATE TABLE offers_new (
  id INTEGER PRIMARY KEY,
  listing_id INTEGER REFERENCES listings (id) ON DELETE CASCADE,
  source TEXT NOT NULL DEFAULT 'listing' CHECK (source IN ('listing', 'folder')),
  -- Folder Offers only: the Store, its id for the product (NULL for a group), its name and link.
  store TEXT REFERENCES stores (code),
  store_listing_id TEXT,
  name TEXT,
  url TEXT,
  -- The normalised mechanism as JSON; NULL only for a folder Offer on no Listing.
  mechanism TEXT,
  description TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  valid_until TEXT NOT NULL,
  loyalty_card TEXT CHECK (loyalty_card IN ('bonuskaart', 'lidl_plus')),
  fetched_at TEXT NOT NULL,
  CHECK (listing_id IS NOT NULL OR (source = 'folder' AND store IS NOT NULL AND name IS NOT NULL))
);

INSERT INTO offers_new (id, listing_id, source, mechanism, description, valid_from, valid_until, loyalty_card, fetched_at)
  SELECT id, listing_id, 'listing', mechanism, description, valid_from, valid_until, loyalty_card, fetched_at FROM offers;

DROP TABLE offers;
ALTER TABLE offers_new RENAME TO offers;

CREATE INDEX offers_by_listing ON offers (listing_id, valid_until);
-- Attaching looks folder Offers up by the Store's id.
CREATE INDEX offers_unattached ON offers (store, store_listing_id) WHERE listing_id IS NULL;
