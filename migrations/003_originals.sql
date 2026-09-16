-- Keep the original upload.
--
-- Until now only derived renditions were stored, which was fine while every
-- derivation happened once at upload time. It stops being fine the moment
-- processing moves off the upload path: a background cutout would re-derive
-- from a lossy WebP, an orientation fix could not be applied retroactively, and
-- a better matting model later would have nothing better to work from.
--
-- Disk is the cheapest thing here — a few MB per garment against a wardrobe of
-- a few hundred, versus re-photographing a closet because a derivation changed.

ALTER TABLE images ADD COLUMN original_ext TEXT;

-- Degrees clockwise applied to the renditions to stand the garment upright.
-- EXIF cannot express this: it describes how the camera was held, not how the
-- garment was lying. Written by the vision pass, which is already looking.
ALTER TABLE images ADD COLUMN upright_rotation INTEGER NOT NULL DEFAULT 0;
