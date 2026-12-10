-- Restore bought history (#55). Closed Trips from before the List became permanent (#53) took their
-- bought Items off the List. Every Product with a ticked purchase in a closed Trip (a trip_items row
-- with ticked_at set) that is not already an Item on the List comes back as an unpicked Item, with
-- the quantity and the Listing of its last purchase (latest ticked_at). A Product is restored once,
-- however often it was bought. Items on the List (Picked or not, chosen or fallback Product; a
-- Store brand item matches its own Listing) are untouched; removed Items do not count as on the List.
-- A migration runs once and is recorded, so a second start restores nothing; on a fresh database
-- there are no Trips and it inserts nothing.

INSERT INTO items (kind, listing_id, quantity, picked, added_at)
SELECT CASE WHEN last.product_id IS NULL THEN 'store_brand' ELSE 'product' END,
       last.listing_id, last.quantity, 0, last.ticked_at
FROM (
  SELECT ti.listing_id, ti.quantity, ti.ticked_at, l.product_id,
         ROW_NUMBER() OVER (
           PARTITION BY COALESCE('p' || l.product_id, 'l' || l.id)
           ORDER BY ti.ticked_at DESC, ti.id DESC) AS rn
  FROM trip_items ti
  JOIN trips t ON t.id = ti.trip_id AND t.status = 'closed'
  JOIN listings l ON l.id = ti.listing_id
  WHERE ti.ticked_at IS NOT NULL
) AS last
WHERE last.rn = 1
  AND NOT EXISTS (
    SELECT 1 FROM items i
    JOIN listings li ON li.id IN (i.listing_id, i.fallback_listing_id)
    WHERE i.removed_at IS NULL
      AND (li.id = last.listing_id OR (last.product_id IS NOT NULL AND li.product_id = last.product_id)))
ORDER BY last.ticked_at, last.listing_id;
