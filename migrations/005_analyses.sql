-- What the model said, kept as the model said it.
--
-- `items` holds only the garment's CURRENT row, so the moment someone corrects
-- a label the evidence that the model got it wrong is gone. Every correction is
-- the most valuable thing this app produces — a human answer to a question the
-- model already answered, about a real wardrobe — and it was being overwritten
-- the instant it was made.
--
-- A table rather than a column on `items`, for three reasons that are not
-- stylistic:
--
--   1. There is no item yet. Labelling happens on `POST /api/analyze`, and the
--      garment row is only created later, after the edit screen. A column on a
--      row that does not exist cannot hold it.
--   2. One garment can be analysed more than once — adding a second photo of
--      the same piece re-reads all of them together. Those are two separate
--      model answers and both are evidence. A column keeps one and destroys
--      the other, which is the same bug this migration exists to fix.
--   3. Write-once is structural here. `updateItem` patches whatever it is
--      handed, so a column on `items` would sit one careless field name away
--      from being rewritten. Nothing updates this table's answers at all.
--
-- The model and the variant are stored with the answer because they change the
-- answer: the same photo at 500px lost a brand label that the same model read
-- at full size. An analysis without the conditions it was produced under is a
-- much weaker piece of evidence, and those conditions are not recoverable after
-- the fact.
CREATE TABLE item_analyses (
  id         TEXT PRIMARY KEY,

  -- Null until the garment is saved: the photos are analysed before any item
  -- exists, and the user may abandon the draft. An unlinked row is still
  -- evidence — it carries the photo ids it was produced from.
  --
  -- CASCADE, so deleting a garment deletes what the model said about it. This
  -- is a wardrobe belonging to two people, not a corpus: "delete" has to mean
  -- delete, the same way removing a garment already removes its photos. It
  -- costs the eval set a row and that is the right trade.
  item_id    TEXT REFERENCES items(id) ON DELETE CASCADE,

  -- Which closet it happened in, so the tester's runs never contaminate a real
  -- evaluation set.
  account_id TEXT NOT NULL,

  -- The conditions. Both change the answer, and neither is recoverable later.
  model      TEXT NOT NULL,
  variant    TEXT NOT NULL,

  -- The inputs: a JSON array of image ids, and whatever the user had already
  -- typed, which is part of the prompt and therefore part of the experiment.
  image_ids  TEXT NOT NULL,
  hint       TEXT,

  -- The model's structured answer, verbatim, as JSON. Never edited.
  analysis   TEXT NOT NULL,

  created_at INTEGER NOT NULL
);

CREATE INDEX item_analyses_item_idx    ON item_analyses(item_id);
CREATE INDEX item_analyses_account_idx ON item_analyses(account_id, created_at);
