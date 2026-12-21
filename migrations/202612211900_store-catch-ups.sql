-- A Store that is asked again after a while (ADR-0014, #130): when it came back, so that it is
-- refreshed once on the coming night if its last successful refresh is more than 8 days old. The
-- refresh that follows ends the catch-up; the Store then keeps the Installation's own night.
CREATE TABLE store_catch_ups (
  store TEXT PRIMARY KEY REFERENCES stores (code),
  -- When the Store was allowed or chosen again (ISO 8601).
  since TEXT NOT NULL
);
