-- Whether the AI has finished reading a garment yet.
--
-- Until now a photo only became a garment once labelling had finished AND the
-- person had reviewed it, which meant standing in front of the wardrobe
-- watching a spinner for 7-20 seconds per piece. Cataloguing a wardrobe is
-- dozens of pieces. The wait was the whole cost of the feature.
--
-- So a photo becomes a garment immediately and the label arrives later. That
-- needs somewhere to say "this one is still being read", because a closet full
-- of garments called "Untitled" with no explanation is worse than the wait.
--
-- Deliberately NOT the existing `status` column. That one is where a garment
-- is in her life — owned, laundry, stored, wishlist, archived — and a piece can
-- perfectly well be `owned` and still be halfway through being read. Folding
-- one into the other would make both unable to express the truth.
--
--   pending  the model has not answered yet
--   done     it answered, or a person typed the fields in
--   failed   it was asked and could not (no API key, a refusal, a dropped call)
--
-- DEFAULT 'done' so every garment already in the closet keeps its meaning:
-- they are all either labelled or typed in by hand, and none of them is
-- waiting for anything.
ALTER TABLE items ADD COLUMN label_state TEXT NOT NULL DEFAULT 'done';

-- The closet asks "what is still being read, in this closet" on every render,
-- so the account leads the index.
CREATE INDEX items_label_state_idx ON items(account_id, label_state);
