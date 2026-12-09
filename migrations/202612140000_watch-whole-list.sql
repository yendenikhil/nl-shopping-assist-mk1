-- Watch the whole List (GLOSSARY: Watch, #57). Every Item on the List is watched, so a Watch set
-- by hand no longer exists. A manual Watch whose Product is not on the List (neither as a chosen
-- nor a fallback Product of an Item) becomes an unpicked Item, so none is lost; the table is then
-- dropped, which makes the conversion happen once. Automatic Watches were never stored: their
-- Products come back as Items through the purchase record.

INSERT INTO items (kind, listing_id, quantity, picked, added_at)
SELECT CASE WHEN l.product_id IS NULL THEN 'store_brand' ELSE 'product' END, l.id, 1, 0, w.decided_at
FROM watches w
JOIN listings l ON l.id = w.listing_id
WHERE w.watched = 1
  -- One Item per Product, even when two of its Listings were each watched.
  AND w.listing_id = (
    SELECT MIN(w2.listing_id) FROM watches w2 JOIN listings l2 ON l2.id = w2.listing_id
    WHERE w2.watched = 1 AND (l2.id = l.id OR (l.product_id IS NOT NULL AND l2.product_id = l.product_id)))
  AND NOT EXISTS (
    SELECT 1 FROM items i
    JOIN listings li ON li.id IN (i.listing_id, i.fallback_listing_id)
    WHERE i.removed_at IS NULL AND (li.id = l.id OR (l.product_id IS NOT NULL AND li.product_id = l.product_id)));

DROP TABLE watches;
