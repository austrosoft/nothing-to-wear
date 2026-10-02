import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { nanoid } from "nanoid";
import { and, eq } from "drizzle-orm";
import { DATA_DIR, getDb, schema } from "@/lib/db";
import { imageUrl, type Variant } from "@/lib/images/url";
import { currentAccountId } from "@/lib/accounts";
import { eq as whereEq } from "drizzle-orm";

// Re-exported so server-side callers can keep importing from one place. Client
// components must import from "@/lib/images/url" directly — this module pulls
// in sharp and node:fs and cannot be bundled for the browser.
export { imageUrl };
export type { Variant };

export const UPLOADS_DIR = path.join(DATA_DIR, "uploads");

const VARIANT_WIDTH: Record<"full" | "thumb", number> = {
  full: 1400,
  thumb: 500,
};

export const ACCEPTED_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "image/avif",
]);

const EXT_FOR_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/avif": "avif",
};

function variantPath(id: string, variant: Variant, originalExt?: string) {
  if (variant === "original") return path.join(UPLOADS_DIR, `${id}.original.${originalExt ?? "bin"}`);
  // Only `cutout` is PNG. `card` is deliberately WebP: it carries the same
  // alpha channel at a fraction of the bytes and decode cost.
  const ext = variant === "cutout" ? "png" : "webp";
  return path.join(UPLOADS_DIR, `${id}.${variant}.${ext}`);
}

/**
 * Writes `full` and `thumb` from a source buffer, optionally standing the
 * garment upright first. Separate from saveImage so renditions can be rebuilt
 * from the retained original after the vision pass reports which way is up.
 */
async function writeRenditions(id: string, source: Buffer, rotate = 0) {
  const base = sharp(source, { failOn: "none" }).autoOrient().rotate(rotate);

  let bytes = 0;
  let width = 0;
  let height = 0;

  for (const variant of ["full", "thumb"] as const) {
    const { data, info } = await base
      .clone()
      .resize({ width: VARIANT_WIDTH[variant], withoutEnlargement: true })
      .webp({ quality: variant === "thumb" ? 78 : 88 })
      .toBuffer({ resolveWithObject: true });
    await fs.writeFile(variantPath(id, variant), data);
    if (variant === "full") {
      bytes = data.length;
      // Measured from what was actually written, never predicted from the
      // source. metadata() on a pipeline reports the INPUT dimensions —
      // auto-orientation shows up only under `meta.autoOrient`, and an explicit
      // rotate() shows up nowhere at all. Predicting here is how the stored
      // width and height end up transposed relative to the bytes on disk.
      width = info.width;
      height = info.height;
    }
  }

  return { bytes, width, height };
}

/**
 * Stores an uploaded photo: normalises rotation, writes `full` and `thumb`
 * renditions, and records the row. Identical bytes reuse the existing row so
 * re-uploading the same photo doesn't duplicate the closet.
 */
export async function saveImage(input: Buffer, mimeType = "image/jpeg") {
  const db = await getDb();
  const accountId = await currentAccountId();
  const sha256 = crypto.createHash("sha256").update(input).digest("hex");

  /*
   * DEDUPE WITHIN AN ACCOUNT, NEVER ACROSS ONE.
   *
   * This matched on the hash alone, which was right when there was one closet
   * and is two bugs with more than one. Two people photographing the same
   * mass-produced white tee produce identical bytes: the second upload would
   * return the FIRST person's row, so one user's garment would point at
   * another user's image — and then fail to load, because the ownership check
   * in /api/images would refuse it. A silent cross-account reference that
   * renders as a broken photo.
   *
   * The cost is a duplicate file when two accounts hold the same picture,
   * which is the right trade: disk is cheap and shared rows between strangers
   * are not.
   */
  const [existing] = await db
    .select()
    .from(schema.images)
    .where(and(eq(schema.images.sha256, sha256), eq(schema.images.accountId, accountId)))
    .limit(1);
  if (existing) return existing;

  await fs.mkdir(UPLOADS_DIR, { recursive: true });
  const id = nanoid(16);
  const originalExt = EXT_FOR_MIME[mimeType] ?? "bin";

  /*
   * Decode before writing anything. This throws on a file that is not an image,
   * which the route turns into a 400 — and doing it first means a rejected
   * upload leaves nothing behind. Writing the original first read more tidily
   * and left an orphaned file for every junk upload, referenced by no row and
   * therefore never cleaned up.
   *
   * metadata() describes the stored pixels; auto-orientation will change them,
   * so record the dimensions it will actually produce.
   */
  const meta = await sharp(input, { failOn: "none" }).metadata();
  const width = meta.autoOrient?.width ?? meta.width ?? 0;
  const height = meta.autoOrient?.height ?? meta.height ?? 0;
  if (!width || !height) {
    throw new Error("Input buffer contains unsupported image format");
  }

  // Keep the upload. Every later derivation — a background cutout, an
  // orientation correction, a better model — works from this rather than from
  // a lossy rendition, and nothing has to be re-photographed.
  await fs.writeFile(variantPath(id, "original", originalExt), input);

  let bytes: number;
  try {
    ({ bytes } = await writeRenditions(id, input));
  } catch (err) {
    // Half a photo on disk is worse than none: nothing references these yet.
    await Promise.all([
      fs.rm(variantPath(id, "original", originalExt), { force: true }),
      fs.rm(variantPath(id, "full"), { force: true }),
      fs.rm(variantPath(id, "thumb"), { force: true }),
    ]);
    throw err;
  }

  const [row] = await db
    .insert(schema.images)
    .values({
      id,
      filename: `${id}.full.webp`,
      mimeType: "image/webp",
      width,
      height,
      bytes,
      sha256,
      originalExt,
      accountId,
      createdAt: Math.floor(Date.now() / 1000),
    })
    .returning();

  return row;
}

/**
 * Whether this account may see this image.
 *
 * `/api/images/[id]` served any id to any caller until accounts arrived. That
 * was harmless with one user and a way to read someone else's wardrobe with
 * two — and the ids are not secret: they are printed in the HTML of every
 * closet page, so it was not even obscurity.
 *
 * Returns false for an unknown id as well as for someone else's, so the route
 * can answer 404 either way and never confirm that an image exists.
 */
export async function accountOwnsImage(id: string, accountId: string): Promise<boolean> {
  const db = await getDb();
  const [row] = await db
    .select({ accountId: schema.images.accountId })
    .from(schema.images)
    .where(eq(schema.images.id, id))
    .limit(1);
  return row?.accountId === accountId;
}

export async function readVariant(id: string, variant: Variant): Promise<Buffer | null> {
  try {
    if (variant === "original") {
      const db = await getDb();
      const [row] = await db
        .select()
        .from(schema.images)
        .where(whereEq(schema.images.id, id))
        .limit(1);
      if (!row?.originalExt) return null;
      return await fs.readFile(variantPath(id, "original", row.originalExt));
    }
    return await fs.readFile(variantPath(id, variant));
  } catch {
    return null;
  }
}

/**
 * Re-derives the renditions from the retained original, standing the garment
 * upright. Called after the vision pass, which is the only thing that knows
 * which way up a garment lying on a floor actually is.
 */
export async function applyUprightRotation(id: string, degrees: number): Promise<boolean> {
  if (degrees % 360 === 0) return false;
  const original = await readVariant(id, "original");
  if (!original) return false;

  const { bytes, width, height } = await writeRenditions(id, original, degrees);

  const db = await getDb();
  await db
    .update(schema.images)
    .set({ uprightRotation: degrees, bytes, width, height })
    .where(whereEq(schema.images.id, id));

  // A cutout derived before the rotation no longer matches the renditions.
  await fs.rm(variantPath(id, "cutout"), { force: true });
  return true;
}

export async function writeVariant(id: string, variant: Variant, data: Buffer) {
  await fs.mkdir(UPLOADS_DIR, { recursive: true });
  await fs.writeFile(variantPath(id, variant), data);
}

/**
 * The longest edge of a `card` rendition.
 *
 * A closet cell is about 140px wide on a 430px phone; 360 covers a 2x screen
 * with room to spare, and is still two orders of magnitude cheaper than the
 * full-resolution cutout it is derived from.
 */
export const CARD_PX = 560;

/** The longest edge of a `chip` rendition — boxes up to 64 CSS px at 3x. */
export const CHIP_PX = 192;

/**
 * The longest edge of a `detail` rendition.
 *
 * The target phone is 430 CSS px across a 3x screen, so 1290 device pixels is
 * the most a full-bleed image can show. 1280 is that, near enough, and about a
 * twentieth of the pixels of a 12MP cutout.
 */
export const DETAIL_PX = 1280;

/**
 * Derives the grid-sized cutout from the full one, writes it, returns it.
 *
 * Done lazily on first request rather than at upload time so that every photo
 * already in the closet gets one without a backfill, and so a failure here
 * degrades to serving something larger rather than to a missing image.
 */
const CUT_SIZE: Record<"chip" | "card" | "detail", number> = {
  chip: CHIP_PX,
  card: CARD_PX,
  detail: DETAIL_PX,
};

export async function buildCardRendition(
  id: string,
  variant: "chip" | "card" | "detail" = "card",
): Promise<Buffer | null> {
  const source = await readVariant(id, "cutout");
  if (!source) return null;

  const px = CUT_SIZE[variant];
  const built = await sharp(source)
    .resize(px, px, { fit: "inside", withoutEnlargement: true })
    // alphaQuality high, quality moderate: the edge of a cutout is what the
    // eye judges, and a soft edge is what makes a cheap cutout look cheap.
    .webp({ quality: variant === "detail" ? 85 : 80, alphaQuality: 95, effort: 4 })
    .toBuffer();

  await writeVariant(id, variant, built);
  return built;
}

/**
 * Removes an image: its row, and every rendition on disk.
 *
 * Deleting a garment used to leave its photos behind forever — `deleteItem`
 * dropped the item row and the FTS entry, the `item_images` rows went with it
 * by cascade, and the image rows and files were simply orphaned. Nothing in the
 * app could reach them afterwards, and nothing could remove them. On a 500MB
 * volume holding a wardrobe that is a leak with a deadline.
 *
 * The file removals are `force: true` because a rendition that was never
 * generated (a cutout the model declined, a card nobody asked for) is a normal
 * state, not an error.
 */
export async function deleteImage(id: string): Promise<void> {
  const db = await getDb();
  const [row] = await db.select().from(schema.images).where(whereEq(schema.images.id, id));

  await Promise.all(
    (["original", "full", "thumb", "cutout", "chip", "card", "detail"] as Variant[]).map((v) =>
      fs.rm(variantPath(id, v, row?.originalExt ?? undefined), { force: true }),
    ),
  );

  await db.delete(schema.images).where(whereEq(schema.images.id, id));
}

/**
 * Whether anything still points at this image: a garment's photos or front,
 * an outfit's cover, a body photo, an account's kept try-on photo, or a kept
 * look preview.
 *
 * Photos are content-addressed and deduped within a closet, so ONE row can be
 * a garment's photo and the try-on photo at once — the same picture uploaded
 * twice. Every "let go of a photo" path asks this before `deleteImage`, or one
 * owner letting go blanks the other.
 */
export async function imageInUse(id: string): Promise<boolean> {
  const db = await getDb();
  const checks = await Promise.all([
    db.select({ x: schema.itemImages.itemId }).from(schema.itemImages).where(whereEq(schema.itemImages.imageId, id)).limit(1),
    db.select({ x: schema.items.id }).from(schema.items).where(whereEq(schema.items.primaryImageId, id)).limit(1),
    db.select({ x: schema.outfits.id }).from(schema.outfits).where(whereEq(schema.outfits.coverImageId, id)).limit(1),
    db.select({ x: schema.bodyPhotos.id }).from(schema.bodyPhotos).where(whereEq(schema.bodyPhotos.imageId, id)).limit(1),
    db.select({ x: schema.accounts.id }).from(schema.accounts).where(whereEq(schema.accounts.tryonPhotoId, id)).limit(1),
    // A kept look preview (026). Deduped like any upload, so two previews can
    // share one row; regenerating one must not blank the other.
    db.select({ x: schema.lookPreviews.id }).from(schema.lookPreviews).where(whereEq(schema.lookPreviews.imageId, id)).limit(1),
  ]);
  return checks.some((rows) => rows.length > 0);
}

export async function hasVariant(id: string, variant: Variant) {
  try {
    await fs.access(variantPath(id, variant));
    return true;
  } catch {
    return false;
  }
}

/** Base64 + media type for a Claude vision content block. */
export async function toClaudeImageSource(id: string, variant: Variant = "full") {
  const buf = await readVariant(id, variant);
  if (!buf) throw new Error(`image ${id} (${variant}) not found on disk`);
  return {
    type: "base64" as const,
    media_type: variant === "cutout" ? ("image/png" as const) : ("image/webp" as const),
    data: buf.toString("base64"),
  };
}
