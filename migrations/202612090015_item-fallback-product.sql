-- An Item's optional fallback Product (GLOSSARY: Item), e.g. 1 L if 1.5 L isn't available.
-- Until Matching introduces Products, a Listing stands in for the Product, as for listing_id.
-- Only Items of kind 'product' have one; NULL means no fallback.

ALTER TABLE items ADD COLUMN fallback_listing_id INTEGER REFERENCES listings (id);
