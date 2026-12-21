-- Which Stores are asked (ADR-0014): the Installation's allowed Stores, and the Stores each
-- Household chooses among them. A Store is asked only when it is allowed and at least one
-- Household chooses it. A fresh database starts with neither; on upgrade every Store that has
-- Listings is allowed and chosen by Household 1, so the existing household sees no change.
CREATE TABLE allowed_stores (
  store TEXT PRIMARY KEY REFERENCES stores (code)
);

CREATE TABLE household_stores (
  household_id INTEGER NOT NULL REFERENCES households (id),
  store TEXT NOT NULL REFERENCES stores (code),
  PRIMARY KEY (household_id, store)
);

INSERT INTO allowed_stores (store) SELECT DISTINCT store FROM listings;
INSERT INTO household_stores (household_id, store) SELECT 1, store FROM allowed_stores;
