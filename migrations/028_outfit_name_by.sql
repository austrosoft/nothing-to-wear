-- Who wrote an outfit's NAME (outfit-edit-01, 9 Oct).
--
-- Editing the pieces of a stylist look re-describes it, and the stylist's
-- names are built from the pieces ("Olive Silk, Dark Leather") — so a name
-- can end up naming a garment that has left the look. The refresh may replace
-- a name the MODEL wrote, never one she typed. Nothing recorded which was
-- which: the name column holds both the same way, which is the
-- `PLACEHOLDER_NAME` lesson (CLAUDE.md) — a value the app writes on her behalf
-- must stay distinguishable from one she gave.
--
--   'ai'   the stylist wrote it (or a refresh rewrote it)
--   'her'  she typed or changed it
--   NULL   unknown — treated as hers, so the name is KEPT
--
-- Backfill from EVIDENCE: a stylist outfit whose updated_at still equals its
-- created_at has never been through an edit, so its name is the stylist's.
-- Anything else might carry a rename and stays NULL. Wearing and archiving do
-- not touch updated_at, so they do not hide an untouched name.
ALTER TABLE outfits ADD COLUMN name_by TEXT;
UPDATE outfits SET name_by = 'ai' WHERE source = 'ai' AND updated_at = created_at;
