-- A Household is told once that a Store it chose is no longer allowed (ADR-0014). A row means it
-- has been told; it goes when the Owner allows the Store again, so a later stop tells again.
CREATE TABLE household_store_notices (
  household_id INTEGER NOT NULL REFERENCES households (id),
  store TEXT NOT NULL REFERENCES stores (code),
  PRIMARY KEY (household_id, store)
);
