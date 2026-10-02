-- "Preview how I look", kept (preview-01, 2 Oct).
--
-- Dominik: "Any outfit (either saved or generated) has a button to 'preview
-- how I look' which then saves it for future (you can always regenerate)".
--
-- KEYED BY THE SET OF GARMENTS, NOT BY AN OUTFIT ROW. `signature` is
-- `lookSignature()` — the item ids sorted and joined with "+", the same
-- definition the stylist uses for "this combination". So a preview made on a
-- stylist look that has no outfit row yet is still there after she saves it,
-- and every saved outfit with the same pieces shows the same picture.
--
-- One preview per set per account; Regenerate replaces the row's image.
--
-- image_id: the generated picture, an ordinary owned upload served by
-- /api/images/[id] with its ownership check. ON DELETE CASCADE — a preview
-- whose picture is gone is nothing.
-- person_image_id: the kept try-on photo it was made from. SET NULL, because
-- changing that photo lets go of the old one and the preview must not hold it
-- on disk; a null or a different id means "made from an earlier photo".
-- filled: JSON list of the TRYON_FILLERS slots drawn in for gaps ("top",
-- "bottom", "shoes"), so "Filled in: white tee" survives a reload.
CREATE TABLE look_previews (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  signature TEXT NOT NULL,
  image_id TEXT NOT NULL REFERENCES images(id) ON DELETE CASCADE,
  person_image_id TEXT REFERENCES images(id) ON DELETE SET NULL,
  model TEXT NOT NULL,
  filled TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX look_previews_account_signature ON look_previews(account_id, signature);
CREATE INDEX look_previews_image ON look_previews(image_id);

-- THE FACE REFERENCE (preview-01). "The face comes out a bit odd": a close-up
-- of the head and hair, cropped from the kept photo and sent as image 2,
-- measured to keep the smile, nose and brows closer at the same speed and
-- cost. The box is found ONCE per kept photo by a cheap vision call and kept
-- here as JSON {"photoId": ..., "box": {x,y,w,h} | null}, fractions 0..1 of
-- the upright image. It names the photo it was measured on, so a box can
-- never be applied to a different picture. Null: not measured yet.
ALTER TABLE accounts ADD COLUMN tryon_face_box TEXT;
