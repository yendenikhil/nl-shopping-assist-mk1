-- The Catalogue no longer comes from Checkjebon (#80): the record of its imports and the per-Store
-- fingerprints go, once what still depends on them is written down on the rows.

-- AH's, Dirk's and Vomar's prices stood still for months in the dataset, so the Price history of
-- their Listings never fetched live holds those. The Store's first Catalogue refresh deletes the
-- points marked here (ADR-0007); what a Connector records from now on is not marked.
ALTER TABLE price_history ADD COLUMN frozen INTEGER NOT NULL DEFAULT 0;
UPDATE price_history SET frozen = 1
WHERE listing_id IN (SELECT id FROM listings WHERE store IN ('ah', 'dirk', 'vomar') AND live_at IS NULL);

-- A Listing the last import left out is no longer sold. That holds until it is seen again, or until
-- its Store's first refresh says what the Store sells (#75).
ALTER TABLE listings ADD COLUMN dropped_by_import INTEGER NOT NULL DEFAULT 0;
UPDATE listings SET dropped_by_import = 1 WHERE updated_at < (SELECT MAX(imported_at) FROM baseline_imports);

-- A live price a later import overwrote is the dataset's, not live. An import did that once the live
-- price was a day old.
UPDATE listings SET live_at = NULL WHERE julianday(updated_at) - julianday(live_at) >= 1;

-- A Store whose part of the dataset stood still had its prices dated by when that part last changed
-- (#48), not by the last import. That date moves onto those Listings, so that months-old prices do
-- not suddenly look new. Only prices that never were the Store's own: not fetched live or refreshed.
UPDATE listings SET updated_at = stores.catalogue_unchanged_since
FROM stores
WHERE stores.code = listings.store AND listings.live_at IS NULL AND listings.refreshed_at IS NULL
  AND stores.catalogue_unchanged_since < listings.updated_at;

DROP TABLE baseline_imports;
ALTER TABLE stores DROP COLUMN catalogue_fingerprint;
ALTER TABLE stores DROP COLUMN catalogue_unchanged_since;
