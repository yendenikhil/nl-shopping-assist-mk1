-- The Catalogue no longer comes from Checkjebon (#80): the record of its imports and the per-Store
-- fingerprints go.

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
