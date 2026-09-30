-- The default for what a garment is FOR becomes Not for work, and every
-- Anytime in the closet moves to it.
--
-- Dominik, 30 Sep 19:31Z, after a Work look came back with a red rib top and
-- a tartan mini: "the mistake that I made is I assume that any time should be
-- the default, but actually not work should be the default. And they should
-- be able to pick that this is an anytime outfit or a work outfit... anything
-- that's been set to anytime needs to be set to not work."
--
-- Work = work + anytime, so with Anytime as the default every untouched
-- garment was in her Work looks (019's stated trade). With Not for work as the
-- default, Work holds only what she marked Work only or Anytime.
--
-- ALL Anytime rows move, hers included, because he said all of them. The
-- previous values are kept in wear_type_022_backup so this is reversible
-- without guessing; wear_type_source is left as it was ('default' stays the
-- app's value, now meaning Not for work).
CREATE TABLE wear_type_022_backup (
  item_id TEXT PRIMARY KEY,
  wear_type TEXT,
  wear_type_source TEXT
);

INSERT INTO wear_type_022_backup (item_id, wear_type, wear_type_source)
  SELECT id, wear_type, wear_type_source FROM items
   WHERE wear_type = 'anytime' OR wear_type IS NULL;

UPDATE items SET wear_type = 'non_work'
 WHERE wear_type = 'anytime' OR wear_type IS NULL;
