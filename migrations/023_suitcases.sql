-- Suitcases: virtual groupings of saved outfits (outfits beta, 2 Oct).
--
-- Dominik: a "Japan trip" or a "Summer collection" — a set of looks she wants
-- to see together, and, for a trip, the list of pieces to pack for them.
--
-- MANY-TO-MANY, and a suitcase never owns an outfit. One look can sit in
-- "Japan trip" and "Work week" at once, so membership is its own table rather
-- than a column on `outfits`. Deleting a suitcase cascades to its membership
-- rows and its ticks — never to an outfit. Deleting (or, today, only ever
-- archiving) an outfit takes its membership rows with it.
CREATE TABLE suitcases (
  id         TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  name       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX suitcases_account_idx ON suitcases(account_id, created_at);

CREATE TABLE suitcase_outfits (
  suitcase_id TEXT NOT NULL REFERENCES suitcases(id) ON DELETE CASCADE,
  outfit_id   TEXT NOT NULL REFERENCES outfits(id) ON DELETE CASCADE,
  added_at    INTEGER NOT NULL,
  PRIMARY KEY (suitcase_id, outfit_id)
);

-- "Which suitcases is this look in" is read on every card.
CREATE INDEX suitcase_outfits_outfit_idx ON suitcase_outfits(outfit_id);

-- The pack list's ticks, per suitcase and per GARMENT rather than per look:
-- the pack list is the unique pieces across the suitcase's looks, so a jumper
-- in three looks is packed once. In the database rather than the browser so a
-- tick made on the phone in the bedroom is still there on the laptop.
--
-- A tick on a piece that later leaves every look in the suitcase is kept, not
-- swept: it is invisible (the list is built from the looks) and it comes back
-- correct if the look is added again.
CREATE TABLE suitcase_packed (
  suitcase_id TEXT NOT NULL REFERENCES suitcases(id) ON DELETE CASCADE,
  item_id     TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  packed_at   INTEGER NOT NULL,
  PRIMARY KEY (suitcase_id, item_id)
);
