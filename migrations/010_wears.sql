-- One row per wearing, because a counter is not a log.
--
-- `outfits.wear_count` says 3. It cannot say that the third time the jumper was
-- too warm, or that the boots were wrong with that skirt — and those sentences
-- are the thing Dominik actually asked for: "you can go back to that style and
-- say, next time I don't like this, this, and this. It's almost like extra
-- instructions."
--
-- `outfits.notes` is one overwritten field, which is the mistake `item_analyses`
-- exists to avoid: the moment she writes a second note the first is gone, and
-- the first is the one that had a date on it.
--
-- So: a row per wearing, with room for what she thought. Nothing updates one.
CREATE TABLE wears (
  id         TEXT PRIMARY KEY,
  outfit_id  TEXT NOT NULL REFERENCES outfits(id) ON DELETE CASCADE,
  -- A DATE, not a timestamp. She logs the day she wore something, sometimes
  -- that evening and sometimes two days later, and "2026-09-19" is the honest
  -- precision. It also makes a calendar a GROUP BY rather than a date-maths
  -- exercise across time zones.
  worn_on    TEXT NOT NULL,
  -- What she would change next time. Null is the common case: most wearings
  -- have nothing to say, and a schema that insists otherwise trains people to
  -- type "fine".
  note       TEXT,
  created_at INTEGER NOT NULL,
  account_id TEXT NOT NULL
);

CREATE INDEX wears_outfit_idx  ON wears(outfit_id, worn_on);
-- The stylist reads the most recent notes for one closet, which is this index.
CREATE INDEX wears_account_idx ON wears(account_id, worn_on);

-- NOT BACKFILLED, DELIBERATELY.
--
-- An outfit with wear_count = 3 and one last_worn_at date could become one row
-- or three. One row is a lie about how often, three is a lie about when, and
-- both would be indistinguishable later from something she actually logged.
-- The counter keeps the history it already has; the log starts today and is
-- true from here.
--
-- So `wear_count` stays authoritative for HOW MANY and is still incremented on
-- every wearing. `wears` is authoritative for WHAT HAPPENED AND WHEN. For
-- outfits that predate this table the two disagree, which is correct.

-- Whether the stylist is allowed to read those notes back.
--
-- Per account and DEFAULT 1, because a note she wrote to be listened to is
-- worth nothing if the default is silence. Off means "dress me from the closet
-- and nothing else" — the fresh start, which is the right answer when last
-- month was a different season or a different body.
--
-- It is a column rather than a constant so it can be turned off on the account
-- screen: a feedback loop nobody can see the switch for is the version of this
-- that makes the stylist feel haunted.
ALTER TABLE accounts ADD COLUMN wear_notes INTEGER NOT NULL DEFAULT 1;
