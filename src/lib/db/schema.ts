/**
 * Drizzle table definitions. These MUST mirror `migrations/*.sql`, which is the
 * source of truth for the schema. Changing a table means a new migration file
 * AND an edit here.
 */
import { sql } from "drizzle-orm";
import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const images = sqliteTable(
  "images",
  {
    id: text("id").primaryKey(),
    filename: text("filename").notNull(),
    mimeType: text("mime_type").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    bytes: integer("bytes").notNull(),
    sha256: text("sha256").notNull(),
    /** Extension of the retained original upload, e.g. "jpg". */
    originalExt: text("original_ext"),
    /**
     * Degrees clockwise already applied to the renditions to stand the garment
     * upright. EXIF cannot express this — it describes how the camera was held,
     * not how the garment was lying.
     */
    uprightRotation: integer("upright_rotation").notNull().default(0),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("images_sha256_idx").on(t.sha256)],
);

/**
 * A separate closet. Not a user: there is one person here and the password gate
 * in middleware still guards everything. This partitions what you see, so a
 * test run and a real wardrobe can share a deployment without sharing a closet.
 */
export const accounts = sqliteTable("accounts", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const items = sqliteTable(
  "items",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    category: text("category").notNull(),
    subcategory: text("subcategory"),
    brand: text("brand"),
    /** JSON array of `{ name, hex }`. */
    colors: text("colors").notNull().default("[]"),
    pattern: text("pattern"),
    material: text("material"),
    formality: integer("formality").notNull().default(2),
    warmth: integer("warmth").notNull().default(3),
    /** JSON array of season names. */
    seasons: text("seasons").notNull().default("[]"),
    fit: text("fit"),
    size: text("size"),
    status: text("status").notNull().default("owned"),
    notes: text("notes"),
    care: text("care"),
    /** AI-written prose the stylist reads when assembling outfits. */
    styleDescription: text("style_description"),
    primaryImageId: text("primary_image_id").references(() => images.id, { onDelete: "set null" }),
    wearCount: integer("wear_count").notNull().default(0),
    lastWornAt: integer("last_worn_at"),
    /** 1 while the AI's guesses are still unconfirmed by the user. */
    aiGenerated: integer("ai_generated").notNull().default(0),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    /**
     * Which closet this belongs to. See `accounts`.
     *
     * No `.references()`, to mirror the migration: SQLite cannot ADD COLUMN
     * with both a non-NULL default and a REFERENCES clause, and this repo's
     * rule is that schema.ts matches the SQL rather than describing something
     * the database does not actually have.
     */
    accountId: text("account_id").notNull().default("main"),
  },
  (t) => [
    index("items_category_idx").on(t.category),
    index("items_status_idx").on(t.status),
    index("items_account_idx").on(t.accountId),
  ],
);

export const itemImages = sqliteTable(
  "item_images",
  {
    itemId: text("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    imageId: text("image_id")
      .notNull()
      .references(() => images.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.itemId, t.imageId] }),
    index("item_images_item_idx").on(t.itemId, t.sortOrder),
  ],
);

export const outfits = sqliteTable(
  "outfits",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    /** The vibe or occasion this was assembled for. */
    occasion: text("occasion"),
    /** Why the stylist chose these pieces. */
    rationale: text("rationale"),
    notes: text("notes"),
    source: text("source").notNull().default("manual"),
    rating: integer("rating"),
    coverImageId: text("cover_image_id").references(() => images.id, { onDelete: "set null" }),
    wearCount: integer("wear_count").notNull().default(0),
    lastWornAt: integer("last_worn_at"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    /**
     * Which closet this belongs to. See `accounts`.
     *
     * No `.references()`, to mirror the migration: SQLite cannot ADD COLUMN
     * with both a non-NULL default and a REFERENCES clause, and this repo's
     * rule is that schema.ts matches the SQL rather than describing something
     * the database does not actually have.
     */
    accountId: text("account_id").notNull().default("main"),
  },
  (t) => [
    index("outfits_source_idx").on(t.source),
    index("outfits_account_idx").on(t.accountId),
  ],
);

export const outfitItems = sqliteTable(
  "outfit_items",
  {
    outfitId: text("outfit_id")
      .notNull()
      .references(() => outfits.id, { onDelete: "cascade" }),
    itemId: text("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    slot: text("slot").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    styleNote: text("style_note"),
  },
  (t) => [
    primaryKey({ columns: [t.outfitId, t.itemId] }),
    index("outfit_items_outfit_idx").on(t.outfitId, t.sortOrder),
  ],
);

export const bodyPhotos = sqliteTable("body_photos", {
  id: text("id").primaryKey(),
  imageId: text("image_id")
    .notNull()
    .references(() => images.id, { onDelete: "cascade" }),
  label: text("label"),
  isDefault: integer("is_default").notNull().default(0),
  createdAt: integer("created_at").notNull(),
});

export const profile = sqliteTable("profile", {
  id: text("id").primaryKey(),
  displayName: text("display_name"),
  /** Free text the stylist always sees, e.g. "I never wear heels". */
  stylePreferences: text("style_preferences"),
  sizes: text("sizes").notNull().default("{}"),
  updatedAt: integer("updated_at").notNull(),
});

export type ImageRow = typeof images.$inferSelect;
export type ItemRow = typeof items.$inferSelect;
export type OutfitRow = typeof outfits.$inferSelect;
export type OutfitItemRow = typeof outfitItems.$inferSelect;
export type BodyPhotoRow = typeof bodyPhotos.$inferSelect;

export const NOW = sql`(unixepoch())`;
