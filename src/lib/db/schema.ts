/**
 * Drizzle table definitions. These MUST mirror `migrations/*.sql`, which is the
 * source of truth for the schema. Changing a table means a new migration file
 * AND an edit here.
 */
import { sql } from "drizzle-orm";
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";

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
    /**
     * Who may fetch this image. See migration 009.
     *
     * The default is the empty string, not "main", and that is deliberate: an
     * insert that forgets an owner then matches no account and 404s, rather
     * than filing a stranger's photo into the owner's closet.
     */
    accountId: text("account_id").notNull().default(""),
  },
  (t) => [index("images_sha256_idx").on(t.sha256), index("images_account_idx").on(t.accountId)],
);

/**
 * One row per wearing.
 *
 * `outfits.wear_count` counts; this remembers. A counter cannot say the third
 * time was too warm, and that sentence is the feature — "next time I don't like
 * this, this and this. It's almost like extra instructions."
 *
 * Append-only in the same spirit as `item_analyses`: nothing updates a wearing.
 */
export const wears = sqliteTable(
  "wears",
  {
    id: text("id").primaryKey(),
    outfitId: text("outfit_id")
      .notNull()
      .references(() => outfits.id, { onDelete: "cascade" }),
    /** "2026-09-19". A day, not an instant — see migration 010. */
    wornOn: text("worn_on").notNull(),
    /** What she would change next time. Usually null, and that is fine. */
    note: text("note"),
    /**
     * "up" | "down" | null — a thumb on this wearing.
     *
     * On the wearing rather than on `outfits.rating`, which is one
     * overwritable integer per outfit and would destroy the previous answer.
     * The same look is right in September and wrong in December; both are
     * true, and the pair is the useful part. See migration 011.
     */
    verdict: text("verdict"),
    createdAt: integer("created_at").notNull(),
    accountId: text("account_id").notNull(),
  },
  (t) => [
    index("wears_outfit_idx").on(t.outfitId, t.wornOn),
    index("wears_account_idx").on(t.accountId, t.wornOn),
  ],
);

/** One row per signed-in browser. The token is hashed, never stored raw. */
export const sessions = sqliteTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
    /** Shown in a device list. Never used to authenticate anything. */
    userAgent: text("user_agent"),
  },
  (t) => [
    index("sessions_account_idx").on(t.accountId),
    index("sessions_expiry_idx").on(t.expiresAt),
  ],
);

/**
 * A separate closet. Not a user: there is one person here and the password gate
 * in middleware still guards everything. This partitions what you see, so a
 * test run and a real wardrobe can share a deployment without sharing a closet.
 */
/**
 * A person, and their closet — one account is one of each. `items.account_id`
 * already meant exactly this, which is why adding credentials moved no rows.
 */
export const accounts = sqliteTable("accounts", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /**
   * Lowercased and trimmed before it arrives, and unique via
   * `accounts_email_idx` rather than a column constraint — SQLite cannot
   * ADD COLUMN ... UNIQUE, and the uniqueness has to live in the database
   * because a check-then-insert in code has a gap two signups fit through.
   *
   * Nullable, and so is the hash: 'main' and 'test' predate any credential, and
   * NULL says "cannot be signed in to", which is true of both until
   * scripts/seed-account.ts gives one an email and a password.
   */
  email: text("email"),
  passwordHash: text("password_hash"),
  /**
   * Whether this account's corrections may be kept as reference data. Per
   * account, because consent the owner gave about his own wardrobe is not
   * consent a stranger gave about theirs.
   */
  trains: integer("trains").notNull().default(1),
  /**
   * Whether the stylist reads recent wear notes back into its prompt.
   *
   * Default on: a note written to be listened to is worth nothing if the
   * default is silence. Off is the fresh start — dress me from the closet and
   * nothing else.
   */
  wearNotes: integer("wear_notes").notNull().default(1),
  /**
   * "men" | "women" — which vocabulary the stylist works in.
   *
   * Required at signup, no default, no third value: menswear and womenswear
   * are different design languages and a stylist that hedges gives worse
   * advice to everyone. Null only on the accounts that predate migration 012,
   * and a null simply omits the line rather than guessing.
   */
  styleFor: text("style_for"),
  /** A HINT, not a rule: "I like preppy things, kind of like a system prompt." */
  aboutMe: text("about_me"),
  createdAt: integer("created_at").notNull(),
  /**
   * 0 | 1 — whether this account may see the alpha stylist. Granted by the
   * owner on /admin, never by the account. See migration 016.
   */
  alphaAccess: integer("alpha_access").notNull().default(0),
  /**
   * "classic" | "alpha" — which stylist this account chose. Honoured only
   * while `alphaAccess` is 1; read it through `stylistVersion()`, never raw.
   */
  stylistVersion: text("stylist_version").notNull().default("classic"),
  /**
   * 0 | 1 — the outfits beta (suitcases, typo search, filters) is on for this
   * account. Flipped from the Outfits header (024). On for every
   * account since 031, and signup writes 1; the column default is still 0.
   */
  outfitsBeta: integer("outfits_beta").notNull().default(0),
  /**
   * The photo try-on dresses, kept so it is chosen once (migration 025). An
   * ordinary `images` row owned by this account; null means none is kept.
   */
  tryonPhotoId: text("tryon_photo_id").references((): AnySQLiteColumn => images.id, {
    onDelete: "set null",
  }),
  /**
   * The kept photo's head-and-hair box (migration 026): JSON
   * `{ photoId, box: {x,y,w,h} | null }`, fractions of the upright image.
   * Null until measured. See `lib/ai/face-box.ts`.
   */
  tryonFaceBox: text("tryon_face_box"),
});

/**
 * Things she does not want, one per row.
 *
 * CONSTRAINTS, where `accounts.aboutMe` is a steer — and keeping those two
 * apart all the way into the prompt is the whole point of this being a table.
 * Blended into one paragraph the hard rules quietly become suggestions.
 */
export const dislikes = sqliteTable(
  "dislikes",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    text: text("text").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("dislikes_account_idx").on(t.accountId, t.createdAt)],
);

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
    /**
     * "pending" | "done" | "failed" — whether the AI has read this yet.
     *
     * Separate from `status`, which is where the garment is in her life. A
     * piece can be `owned` and still halfway through being read.
     */
    labelState: text("label_state").notNull().default("done"),
    /**
     * When a person last confirmed what the AI said. Null means nobody has.
     *
     * Not the same as `aiGenerated`, which records that a model wrote the
     * label — a permanent fact, and the one item_analyses is evaluated
     * against. This records that a human has since agreed with it.
     */
    reviewedAt: integer("reviewed_at"),
    /**
     * "edited" | "confirmed" | "opened" | "dismissed" — HOW it left the queue.
     *
     * `reviewedAt` answers a UI question ("does this still need her"), and
     * since opening a garment and dismissing the queue in bulk both answer it,
     * it can no longer say how much a human label is worth. This can: only
     * `edited` and `confirmed` are endorsements, and item_analyses is
     * evaluated against endorsements. Written upgrade-only — see markReviewed.
     */
    reviewedVia: text("reviewed_via"),
    /**
     * How many times a model has been asked to read this garment, and when it
     * was last asked. Bumped on EVERY attempt, success or failure.
     *
     * The counter is what stops the opportunistic retry becoming an infinite
     * loop: a photo the model can never read would otherwise be retried on
     * every capture, for ever, at a cost per try.
     */
    labelAttempts: integer("label_attempts").notNull().default(0),
    labelTriedAt: integer("label_tried_at"),
    /**
     * "work" | "non_work" | "anytime" — what she wears it FOR. Always written
     * since migration 019: a new garment is 'anytime'. The column stays
     * nullable only because SQLite cannot tighten one in place.
     */
    wearType: text("wear_type"),
    /**
     * 'her' | 'default' — who chose `wear_type`. 'default' is the app's
     * Anytime, written because nothing else had; 'her' is the form or Select
     * mode. Migration 019. Nothing but a person moves it to 'her'.
     */
    wearTypeSource: text("wear_type_source"),
    /** The model's category, when the app moved the piece off it. Migration 029. */
    categoryFrom: text("category_from"),
    /** 1 once a person has decided the category; the app then leaves it alone. */
    categorySettled: integer("category_settled").notNull().default(0),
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
    index("items_label_state_idx").on(t.accountId, t.labelState),
    index("items_reviewed_idx").on(t.accountId, t.reviewedAt, t.createdAt),
    // The retry sweep's own query, which runs on every capture.
    index("items_label_retry_idx").on(t.accountId, t.labelState, t.labelTriedAt),
    index("items_reviewed_via_idx").on(t.accountId, t.reviewedVia),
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
    /** 'manual' | 'ai' | 'ai_inspired' (an AI look whose pieces she changed). */
    source: text("source").notNull().default("manual"),
    /** Who wrote `name`: 'ai' | 'her' | null (unknown, kept). Migration 028. */
    nameBy: text("name_by"),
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
    /**
     * When she put this outfit away (migration 021). NULL is "in the list".
     * An archive, never a delete: pieces, wears, notes and counters all stay,
     * and "Bring back" sets this to NULL again.
     */
    archivedAt: integer("archived_at"),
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

/**
 * What the model said about a garment, at the moment it said it.
 *
 * Append-only by construction: rows are inserted on the analyse path and the
 * answer is never updated. `itemId` is the one field that is ever filled in
 * afterwards, and only from null, when the garment the photos became is saved.
 * See migrations/005_analyses.sql for why this is a table and not a column.
 */
export const itemAnalyses = sqliteTable(
  "item_analyses",
  {
    id: text("id").primaryKey(),
    /** Null until the draft is saved; the analysis happens before the item exists. */
    itemId: text("item_id").references(() => items.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    /** The model that produced the answer, and the rendition it was shown. */
    model: text("model").notNull(),
    variant: text("variant").notNull(),
    /** JSON array of image ids. */
    imageIds: text("image_ids").notNull(),
    /** Whatever the user had already typed — part of the prompt. */
    hint: text("hint"),
    /** The structured answer, verbatim JSON. Never edited. */
    analysis: text("analysis").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("item_analyses_item_idx").on(t.itemId),
    index("item_analyses_account_idx").on(t.accountId, t.createdAt),
  ],
);

export type ImageRow = typeof images.$inferSelect;
export type ItemAnalysisRow = typeof itemAnalyses.$inferSelect;
export type ItemRow = typeof items.$inferSelect;
export type OutfitRow = typeof outfits.$inferSelect;
export type OutfitItemRow = typeof outfitItems.$inferSelect;
export type BodyPhotoRow = typeof bodyPhotos.$inferSelect;

export const NOW = sql`(unixepoch())`;

/**
 * What the "labels are failing" alert has already said — see lib/alerts.ts
 * and migration 014. In the database rather than memory so that a restart,
 * which is every deploy, does not re-send a live alert.
 */
export const labelAlerts = sqliteTable("label_alerts", {
  cause: text("cause").primaryKey(),
  sentAt: integer("sent_at").notNull(),
  since: integer("since").notNull(),
  open: integer("open").notNull().default(1),
  detail: text("detail"),
});

/**
 * What happens in the stylist, per version — see migration 017 and
 * lib/stylist-events.ts. Counts and times only; no garment names, no text.
 */
export const stylistEvents = sqliteTable(
  "stylist_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    accountId: text("account_id").notNull(),
    sessionId: text("session_id").notNull(),
    version: text("version").notNull(),
    event: text("event").notNull(),
    round: integer("round").notNull().default(0),
    looks: integer("looks").notNull().default(0),
    keep: integer("keep").notNull().default(0),
    reject: integer("reject").notNull().default(0),
    ms: integer("ms").notNull().default(0),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("stylist_events_session_idx").on(t.sessionId, t.event),
    index("stylist_events_version_idx").on(t.version, t.event, t.createdAt),
  ],
);

/**
 * One row per Claude call — see migration 018 and lib/ai/usage.ts. Tokens and
 * timings only; price is computed when read, from PRICES in lib/ai/client.ts.
 */
export const modelCalls = sqliteTable(
  "model_calls",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    accountId: text("account_id").notNull(),
    feature: text("feature").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    ms: integer("ms").notNull().default(0),
    ok: integer("ok").notNull().default(1),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("model_calls_time_idx").on(t.createdAt, t.feature)],
);


/**
 * What 022 changed: every garment it moved from Anytime to Not for work, with
 * the values it had. Nothing reads it; it is the way back if that move is ever
 * undone.
 */
export const wearType022Backup = sqliteTable("wear_type_022_backup", {
  itemId: text("item_id").primaryKey(),
  wearType: text("wear_type"),
  wearTypeSource: text("wear_type_source"),
});

/**
 * Suitcases — virtual groupings of saved outfits (migration 023). One outfit
 * can be in many; deleting a suitcase never deletes an outfit.
 */
export const suitcases = sqliteTable(
  "suitcases",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    name: text("name").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("suitcases_account_idx").on(t.accountId, t.createdAt)],
);

export const suitcaseOutfits = sqliteTable(
  "suitcase_outfits",
  {
    suitcaseId: text("suitcase_id")
      .notNull()
      .references(() => suitcases.id, { onDelete: "cascade" }),
    outfitId: text("outfit_id")
      .notNull()
      .references(() => outfits.id, { onDelete: "cascade" }),
    addedAt: integer("added_at").notNull(),
    /** The day this look is for in this suitcase, YYYY-MM-DD (031). Null: no day yet. */
    plannedDate: text("planned_date"),
  },
  (t) => [
    primaryKey({ columns: [t.suitcaseId, t.outfitId] }),
    index("suitcase_outfits_outfit_idx").on(t.outfitId),
  ],
);

/** The pack list's ticks: one row per garment packed for a suitcase. */
export const suitcasePacked = sqliteTable(
  "suitcase_packed",
  {
    suitcaseId: text("suitcase_id")
      .notNull()
      .references(() => suitcases.id, { onDelete: "cascade" }),
    itemId: text("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    packedAt: integer("packed_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.suitcaseId, t.itemId] })],
);

/**
 * A kept try-on picture of one SET of garments (migration 026). Keyed by
 * `lookSignature()`, not by outfit, so a stylist look and a saved outfit with
 * the same pieces share one preview. One per set per account; Regenerate
 * replaces `imageId`.
 */
export const lookPreviews = sqliteTable(
  "look_previews",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    signature: text("signature").notNull(),
    imageId: text("image_id")
      .notNull()
      .references(() => images.id, { onDelete: "cascade" }),
    /** The kept photo it was made from; null once that photo has been let go. */
    personImageId: text("person_image_id").references(() => images.id, { onDelete: "set null" }),
    model: text("model").notNull(),
    /** JSON array of TRYON_FILLERS keys drawn in for gaps. */
    filled: text("filled").notNull().default("[]"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("look_previews_account_signature").on(t.accountId, t.signature),
    index("look_previews_image").on(t.imageId),
  ],
);

/**
 * One-time password reset links (migration 027). The token is hashed, never
 * stored raw — see lib/password-reset.ts.
 */
export const passwordResets = sqliteTable(
  "password_resets",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
    usedAt: integer("used_at"),
    createdBy: text("created_by", { enum: ["self", "owner"] }).notNull(),
  },
  (t) => [
    uniqueIndex("password_resets_token").on(t.tokenHash),
    index("password_resets_account").on(t.accountId),
  ],
);
