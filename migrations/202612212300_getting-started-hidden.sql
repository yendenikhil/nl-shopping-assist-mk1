-- A Member who hid the Getting started card (#139). Hiding is per Member; a Member with no row
-- sees the card, so after the upgrade everybody does. It goes with the Member.
CREATE TABLE getting_started_hidden (
  member_id INTEGER PRIMARY KEY REFERENCES members (id) ON DELETE CASCADE
);
