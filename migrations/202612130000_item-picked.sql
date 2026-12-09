-- Picked (GLOSSARY): the checkbox on a List Item. Validation takes only the Picked Items and
-- unpicks them as it puts them on the Trip. Items already on the List stay Picked.
ALTER TABLE items ADD COLUMN picked INTEGER NOT NULL DEFAULT 1 CHECK (picked IN (0, 1));
