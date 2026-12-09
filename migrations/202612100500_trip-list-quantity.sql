-- One live Trip (#34): the List's quantity the Trip last took for the Item, so extending an open
-- Trip can tell a change on the List from a quantity the Trip raised itself (a multi-buy Offer).
ALTER TABLE trip_items ADD COLUMN list_quantity INTEGER;
UPDATE trip_items SET list_quantity = quantity;
