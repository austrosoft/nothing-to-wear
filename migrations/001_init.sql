-- Core wardrobe schema.

CREATE TABLE images (
  id          TEXT PRIMARY KEY,
  filename    TEXT NOT NULL,          -- relative to data/uploads
  mime_type   TEXT NOT NULL,
  width       INTEGER NOT NULL,
  height      INTEGER NOT NULL,
  bytes       INTEGER NOT NULL,
  sha256      TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX images_sha256_idx ON images (sha256);

CREATE TABLE items (
  id                 TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  category           TEXT NOT NULL,
  subcategory        TEXT,
  brand              TEXT,
  colors             TEXT NOT NULL DEFAULT '[]',   -- JSON: [{name, hex}]
  pattern            TEXT,
  material           TEXT,
  formality          INTEGER NOT NULL DEFAULT 2,   -- 1..5
  warmth             INTEGER NOT NULL DEFAULT 3,   -- 1..5
  seasons            TEXT NOT NULL DEFAULT '[]',   -- JSON: ["spring", ...]
  fit                TEXT,
  size               TEXT,
  status             TEXT NOT NULL DEFAULT 'owned',
  notes              TEXT,
  care               TEXT,
  style_description  TEXT,                          -- AI-written, fed to the stylist
  primary_image_id   TEXT REFERENCES images (id) ON DELETE SET NULL,
  wear_count         INTEGER NOT NULL DEFAULT 0,
  last_worn_at       INTEGER,
  ai_generated       INTEGER NOT NULL DEFAULT 0,    -- 1 if fields came from AI and were not yet confirmed
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL
);
CREATE INDEX items_category_idx ON items (category);
CREATE INDEX items_status_idx ON items (status);

CREATE TABLE item_images (
  item_id     TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
  image_id    TEXT NOT NULL REFERENCES images (id) ON DELETE CASCADE,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (item_id, image_id)
);
CREATE INDEX item_images_item_idx ON item_images (item_id, sort_order);

CREATE TABLE outfits (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  occasion      TEXT,                                -- the vibe/prompt this was built for
  rationale     TEXT,                                -- why the stylist picked it
  notes         TEXT,
  source        TEXT NOT NULL DEFAULT 'manual',      -- 'manual' | 'ai'
  rating        INTEGER,                             -- 1..5, user feedback
  cover_image_id TEXT REFERENCES images (id) ON DELETE SET NULL,
  wear_count    INTEGER NOT NULL DEFAULT 0,
  last_worn_at  INTEGER,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX outfits_source_idx ON outfits (source);

CREATE TABLE outfit_items (
  outfit_id   TEXT NOT NULL REFERENCES outfits (id) ON DELETE CASCADE,
  item_id     TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
  slot        TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  style_note  TEXT,                                  -- "sleeves rolled", "tucked in"
  PRIMARY KEY (outfit_id, item_id)
);
CREATE INDEX outfit_items_outfit_idx ON outfit_items (outfit_id, sort_order);

-- Photos of the wearer, used later by the try-on renderer and by the stylist
-- for colouring/proportion context.
CREATE TABLE body_photos (
  id          TEXT PRIMARY KEY,
  image_id    TEXT NOT NULL REFERENCES images (id) ON DELETE CASCADE,
  label       TEXT,
  is_default  INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);

-- Single-row preferences blob (id is always 'me' for now).
CREATE TABLE profile (
  id                TEXT PRIMARY KEY,
  display_name      TEXT,
  style_preferences TEXT,       -- free text the stylist always sees
  sizes             TEXT NOT NULL DEFAULT '{}',   -- JSON
  updated_at        INTEGER NOT NULL
);
