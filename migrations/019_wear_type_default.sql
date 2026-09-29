-- What a garment is FOR now has a default: Anytime. And a record of who said so.
--
-- Dominik, 28 Sep, 20:39Z: "default should be anytime, you can't have no
-- default." Migration 015 made the column nullable with no default so that
-- "she hasn't said" stayed distinguishable from an answer. That rule survives;
-- it moves into its own column instead of living in a null.
--
-- The consequence, told to him before building: Work = work + anytime, so a
-- garment nobody has tagged now appears in her Work looks. That is the trade
-- he chose. wear_type_source is what keeps it honest and reversible — a value
-- the app wrote on her behalf must stay distinguishable from one she gave (the
-- endorsement rule in CLAUDE.md), or a later repair has to choose between
-- overwriting her and abandoning its own default.
--
--   'her'      she set it: the garment form, or the closet's Select mode.
--   'default'  the app wrote 'anytime' because nothing else had.
--
-- Order matters: mark her answers BEFORE filling the nulls, or every row reads
-- as hers.
ALTER TABLE items ADD COLUMN wear_type_source TEXT;

UPDATE items SET wear_type_source = 'her' WHERE wear_type IS NOT NULL;

UPDATE items SET wear_type = 'anytime', wear_type_source = 'default'
 WHERE wear_type IS NULL;
