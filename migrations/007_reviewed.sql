-- When a person last looked at what the AI said about a garment.
--
-- Photographing is now a fast loop — snap, snap, snap, and the labels land
-- behind you. That trade moves the reviewing to afterwards, and afterwards
-- needs somewhere to stand: which pieces has nobody actually looked at yet?
--
-- `ai_generated` already says "a model wrote this", but it cannot say whether
-- anyone has since agreed with it, and it must not be repurposed to: whether a
-- label came from a model is a permanent fact about that label, and it is the
-- thing `item_analyses` is being collected against. Overwriting it to mean
-- "seen" would quietly corrupt the evaluation set.
--
-- NULL means nobody has confirmed this one. Set when she accepts or edits it.
--
-- Existing garments are left NULL rather than backfilled to "reviewed". They
-- were saved through the old flow, which showed her the form before saving —
-- but the honest answer to "did she confirm this label" is that we do not
-- know, and a review queue that quietly hides pieces is worse than one that
-- offers a few she has already seen.
ALTER TABLE items ADD COLUMN reviewed_at INTEGER;

-- The review queue asks "in this closet, what is unconfirmed, newest first".
CREATE INDEX items_reviewed_idx ON items(account_id, reviewed_at, created_at);
