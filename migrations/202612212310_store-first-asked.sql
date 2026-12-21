-- When a Store was first asked by any Household (#139), so the Getting started card and search can
-- say about how long its first fill has left. Stores asked before this have no row: they show the
-- whole expected time until they answer.
CREATE TABLE store_first_asked (
  store TEXT PRIMARY KEY REFERENCES stores (code),
  -- ISO 8601, from the injected clock.
  at TEXT NOT NULL
);
