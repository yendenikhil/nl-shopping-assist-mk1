-- Lidl is no longer a Store (#74). Its Listings, Offers, Matches and Price history go, except what a
-- Trip refers to, so past Trips read as before. A List Item whose only Listing was at Lidl keeps it
-- too, so it still loads and can be removed. The `stores` row stays: past Trips name it.

-- What was chosen on an open Trip about Lidl is forgotten; a closed Trip keeps it.
DELETE FROM trip_rejected_options
WHERE listing_id IN (SELECT id FROM listings WHERE store = 'lidl')
  AND trip_id IN (SELECT id FROM trips WHERE status != 'closed');
DELETE FROM trip_excluded_stores
WHERE store = 'lidl' AND trip_id IN (SELECT id FROM trips WHERE status != 'closed');

-- A Product Item on no Trip moves from its Lidl Listing to another Store's Listing of the same
-- Product, the latest seen. An Item on a Trip keeps it: the Trip shows the Item by that name.
UPDATE items SET listing_id = (
  SELECT o.id FROM listings l JOIN listings o ON o.product_id = l.product_id
  WHERE l.id = items.listing_id AND o.store != 'lidl' AND o.store_listing_id NOT LIKE 'hand:%' AND o.store_listing_id NOT LIKE 'retired:%'
  ORDER BY o.updated_at DESC, o.price_cents, o.id LIMIT 1)
WHERE kind = 'product'
  AND id NOT IN (SELECT item_id FROM trip_items)
  AND listing_id IN (
    SELECT l.id FROM listings l JOIN listings o ON o.product_id = l.product_id
    WHERE l.store = 'lidl' AND o.store != 'lidl' AND o.store_listing_id NOT LIKE 'hand:%' AND o.store_listing_id NOT LIKE 'retired:%');

-- A fallback at Lidl moves the same way, or is cleared when no other Store sells it.
UPDATE items SET fallback_listing_id = (
  SELECT o.id FROM listings l JOIN listings o ON o.product_id = l.product_id
  WHERE l.id = items.fallback_listing_id AND o.store != 'lidl' AND o.store_listing_id NOT LIKE 'hand:%' AND o.store_listing_id NOT LIKE 'retired:%'
    AND o.id != items.listing_id
  ORDER BY o.updated_at DESC, o.price_cents, o.id LIMIT 1)
WHERE fallback_listing_id IN (SELECT id FROM listings WHERE store = 'lidl');

-- Items long off the List, on no Trip, that only Lidl sold: nothing shows them any more.
CREATE TEMP TABLE forgotten_items AS
SELECT id FROM items
WHERE removed_at IS NOT NULL
  AND listing_id IN (SELECT id FROM listings WHERE store = 'lidl')
  AND id NOT IN (SELECT item_id FROM trip_items);
DELETE FROM item_rejected_suggestions WHERE item_id IN (SELECT id FROM forgotten_items);
DELETE FROM trip_accepted_suggestions WHERE item_id IN (SELECT id FROM forgotten_items);
DELETE FROM trip_rejected_options WHERE item_id IN (SELECT id FROM forgotten_items);
DELETE FROM items WHERE id IN (SELECT id FROM forgotten_items);
DROP TABLE forgotten_items;

-- Matches of Lidl Listings, and Matches proposing a Product only Lidl sells.
DELETE FROM matches
WHERE listing_id IN (SELECT id FROM listings WHERE store = 'lidl')
   OR (product_id IN (SELECT product_id FROM listings WHERE store = 'lidl' AND product_id IS NOT NULL)
       AND product_id NOT IN (SELECT product_id FROM listings
         WHERE store != 'lidl' AND store_listing_id NOT LIKE 'hand:%' AND store_listing_id NOT LIKE 'retired:%'
           AND product_id IS NOT NULL));

DELETE FROM offers WHERE store = 'lidl' OR listing_id IN (SELECT id FROM listings WHERE store = 'lidl');
DELETE FROM pushed_offers WHERE listing_id IN (SELECT id FROM listings WHERE store = 'lidl');

-- A Trip judges its frozen prices against Price history, so that of a Listing bought on one stays.
DELETE FROM price_history
WHERE listing_id IN (SELECT id FROM listings WHERE store = 'lidl')
  AND listing_id NOT IN (SELECT listing_id FROM trip_items WHERE listing_id IS NOT NULL);

DELETE FROM listings
WHERE store = 'lidl'
  AND id NOT IN (SELECT listing_id FROM items)
  AND id NOT IN (SELECT fallback_listing_id FROM items WHERE fallback_listing_id IS NOT NULL)
  AND id NOT IN (SELECT listing_id FROM trip_items WHERE listing_id IS NOT NULL)
  AND id NOT IN (SELECT listing_id FROM trip_rejected_options);

-- Products no Listing is left on (their Matches go with them).
DELETE FROM products WHERE id NOT IN (SELECT product_id FROM listings WHERE product_id IS NOT NULL);

DELETE FROM broken_connectors WHERE store = 'lidl';

-- Settings that name Lidl, or a Store cap above the four Stores left.
UPDATE settings SET value = json_remove(value, '$.lidl') WHERE key = 'homeBranches';
UPDATE settings SET value = '4' WHERE key = 'storeCap' AND CAST(value AS INTEGER) > 4;
