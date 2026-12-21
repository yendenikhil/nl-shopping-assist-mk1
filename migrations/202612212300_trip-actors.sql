-- Who ticked an Item, confirmed a Trip and closed it (ADR-0016): the Member's id. A removed Member
-- is still named by the Activity, which keeps the name they had.
ALTER TABLE trip_items ADD COLUMN ticked_by INTEGER;
ALTER TABLE trips ADD COLUMN confirmed_by INTEGER;
ALTER TABLE trips ADD COLUMN closed_by INTEGER;
