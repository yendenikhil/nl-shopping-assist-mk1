-- Remove hand-entered prices (#73). A typed price was kept on a placeholder Listing of its own
-- (store_listing_id 'hand:<productId>' at Vomar). The prices and those Listings go. Some cannot be
-- deleted: a Trip that bought one shows the Store and name from it, and an Item may stand for its
-- Product with one. Those are kept as retired Listings ('retired:<id>'): no price, and the app
-- never sells, matches or searches them.

-- A rejection of an option that no longer exists means nothing.
DELETE FROM trip_rejected_options
WHERE listing_id IN (SELECT id FROM listings WHERE store_listing_id LIKE 'hand:%');

-- An Item (restored from a purchase, say) moves to a real Listing of the same Product, so it is still
-- compared. With none, it keeps the retired one. A Lidl Listing still here is only for a past Trip
-- (202612191939), so it does not count.
UPDATE items SET listing_id = coalesce(
  (SELECT real.id FROM listings hand JOIN listings real ON real.product_id = hand.product_id
   WHERE hand.id = items.listing_id AND real.store != 'lidl' AND real.store_listing_id NOT LIKE 'hand:%'
   ORDER BY real.updated_at DESC, real.price_cents, real.id LIMIT 1),
  listing_id)
WHERE listing_id IN (SELECT id FROM listings WHERE store_listing_id LIKE 'hand:%');

UPDATE items SET fallback_listing_id = coalesce(
  (SELECT real.id FROM listings hand JOIN listings real ON real.product_id = hand.product_id
   WHERE hand.id = items.fallback_listing_id AND real.store != 'lidl' AND real.store_listing_id NOT LIKE 'hand:%'
   ORDER BY real.updated_at DESC, real.price_cents, real.id LIMIT 1),
  fallback_listing_id)
WHERE fallback_listing_id IN (SELECT id FROM listings WHERE store_listing_id LIKE 'hand:%');

DELETE FROM price_history
WHERE listing_id IN (SELECT id FROM listings WHERE store_listing_id LIKE 'hand:%');

DELETE FROM listings
WHERE store_listing_id LIKE 'hand:%'
  AND id NOT IN (SELECT listing_id FROM items)
  AND id NOT IN (SELECT fallback_listing_id FROM items WHERE fallback_listing_id IS NOT NULL)
  AND id NOT IN (SELECT listing_id FROM trip_items WHERE listing_id IS NOT NULL);

UPDATE listings SET store_listing_id = 'retired:' || id, price_cents = 0
WHERE store_listing_id LIKE 'hand:%';
