-- Labelling retries: how many times, and when last tried.
--
-- The app retries stale reads opportunistically on traffic it already has, so
-- an outage heals itself on the next photo. Without a counter that is an
-- infinite loop burning credits on a photo that will never read, which is why
-- these two columns come first.

ALTER TABLE items ADD COLUMN label_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE items ADD COLUMN label_tried_at INTEGER;

-- The sweep's own query, which now runs on every capture.
CREATE INDEX IF NOT EXISTS items_label_retry_idx
  ON items (account_id, label_state, label_tried_at);

-- REPAIR THE ROWS THE ai_generated BUG PRODUCED.
--
-- /api/capture used to set ai_generated = 1 at creation, before any model had
-- seen the photo. markLabelFailed reads that flag as "a model has already named
-- this piece", so a garment whose FIRST read failed was filed as `done` instead
-- of `failed` — carrying a flag saying it had been labelled when nothing had
-- read it. Twenty-one garments landed that way during the credit outage on
-- 28 Sept, between 09:34:13Z and 09:48:24Z.
--
-- The retry sweep selects on label_state, so without this repair it would skip
-- every one of them: the rows say `done` and the sweep would believe it.
--
-- Deliberately narrow, and each clause is load-bearing:
--   name = 'New piece'      the placeholder createItem writes. applyLabel always
--                           replaces it with a real name, so this alone means no
--                           label was ever applied.
--   ai_generated = 1        the false claim. A correctly-created unlabelled
--                           garment has 0 and is already `failed`.
--   label_state = 'done'    only the misfiled ones; leave anything mid-read.
--   reviewed_via not an     SHE MAY HAVE TYPED A NAME HERSELF. Editing sets
--   endorsement             reviewed_via = 'edited', and that is an endorsement:
--                           her answer is not ours to reset. But `opened` and
--                           `dismissed` are NOT endorsements — she looked at an
--                           unnamed garment, or cleared the queue. Excluding
--                           those would leave a garment she merely GLANCED at
--                           broken for ever, which is the exact rule this is
--                           supposed to enforce.
UPDATE items
   SET label_state = 'failed',
       ai_generated = 0
 WHERE label_state = 'done'
   AND ai_generated = 1
   AND (reviewed_via IS NULL OR reviewed_via IN ('opened', 'dismissed'))
   AND name = 'New piece';
