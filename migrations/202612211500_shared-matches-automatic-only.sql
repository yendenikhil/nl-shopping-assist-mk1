-- The shared Products are rebuilt from automatic Matches alone (ADR-0011, #126). Until now a hand
-- link or a confirmed Match moved Listings between Products for everyone. From now on a Household's
-- decisions are its own pairs (household_pairs), laid on top of the shared automatic Matches.
--
-- A Listing stays on its Product only if the Matcher put it there ('auto' Match) or it founded it:
-- the oldest Listing that neither joined automatically nor was confirmed into it. Every other
-- Listing becomes a Product of its own. So that Household 1 sees no difference, "same" pairs are
-- written between every two Listings of a Product that were not both kept together.

CREATE TEMP TABLE kept AS
  SELECT l.id AS listing_id
  FROM listings l
  WHERE l.product_id IS NOT NULL
    AND (
      EXISTS (SELECT 1 FROM matches m WHERE m.listing_id = l.id AND m.product_id = l.product_id AND m.status = 'auto')
      OR l.id = COALESCE(
        (SELECT MIN(o.id) FROM listings o
          WHERE o.product_id = l.product_id
            AND NOT EXISTS (SELECT 1 FROM matches m WHERE m.listing_id = o.id AND m.product_id = o.product_id AND m.status IN ('auto', 'confirmed'))),
        (SELECT MIN(o.id) FROM listings o WHERE o.product_id = l.product_id)
      )
    );

-- Household 1's "same" pairs for what the shared Products no longer hold together.
INSERT OR IGNORE INTO household_pairs (household_id, store_a, id_a, store_b, id_b, same)
  SELECT 1, a.store, a.store_listing_id, b.store, b.store_listing_id, 1
  FROM listings a
  JOIN listings b ON b.product_id = a.product_id
    AND (a.store < b.store OR (a.store = b.store AND a.store_listing_id < b.store_listing_id))
  WHERE a.product_id IS NOT NULL
    AND (a.id NOT IN (SELECT listing_id FROM kept) OR b.id NOT IN (SELECT listing_id FROM kept));

-- Each Listing that is not kept becomes a Product of its own.
CREATE TEMP TABLE leaving AS
  SELECT l.id AS listing_id, p.brand, p.good_key, p.created_at
  FROM listings l JOIN products p ON p.id = l.product_id
  WHERE l.id NOT IN (SELECT listing_id FROM kept);

INSERT INTO products (brand, good_key, created_at)
  SELECT brand, good_key, 'leaving:' || listing_id FROM leaving ORDER BY listing_id;

UPDATE listings SET product_id = (SELECT p.id FROM products p WHERE p.created_at = 'leaving:' || listings.id)
  WHERE id IN (SELECT listing_id FROM leaving);

UPDATE products SET created_at = (SELECT v.created_at FROM leaving v WHERE 'leaving:' || v.listing_id = products.created_at)
  WHERE created_at LIKE 'leaving:%';

DROP TABLE leaving;
DROP TABLE kept;

-- A proposal the first Household answered is a question for the others again; its answer lives in
-- its pairs. What a hand link or unlink wrote (a score of 1 or 0 without differences) is only its pairs.
UPDATE matches SET status = 'pending', decided_at = NULL
  WHERE status IN ('confirmed', 'rejected') AND score > 0 AND NOT (score = 1 AND differences = '[]');
DELETE FROM matches WHERE status IN ('confirmed', 'rejected');
