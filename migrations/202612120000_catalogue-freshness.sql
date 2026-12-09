-- How fresh the Baseline catalogue is (#47, #48).

-- When the dataset file last changed, as its source reports it (ISO 8601); null when unknown.
ALTER TABLE baseline_imports ADD COLUMN file_changed_at TEXT;

-- Each Store's part of the last import, fingerprinted (its Listings and prices), and since when
-- that part has been the same. A Store frozen inside a file that still changes daily keeps its
-- date, so its catalogue prices are dated by when they last changed.
ALTER TABLE stores ADD COLUMN catalogue_fingerprint TEXT;
ALTER TABLE stores ADD COLUMN catalogue_unchanged_since TEXT;
