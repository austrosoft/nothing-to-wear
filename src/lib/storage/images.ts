import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { nanoid } from "nanoid";
import { eq } from "drizzle-orm";
import { DATA_DIR, getDb, schema } from "@/lib/db";
import { imageUrl, type Variant } from "@/lib/images/url";

// Re-exported so server-side callers can keep importing from one place. Client
// components must import from "@/lib/images/url" directly — this module pulls
// in sharp and node:fs and cannot be bundled for the browser.
export { imageUrl };
export type { Variant };

export const UPLOADS_DIR = path.join(DATA_DIR, "uploads");

const VARIANT_WIDTH: Record<Exclude<Variant, "cutout">, number> = {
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

function variantPath(id: string, variant: Variant) {
  const ext = variant === "cutout" ? "png" : "webp";
  return path.join(UPLOADS_DIR, `${id}.${variant}.${ext}`);
}

/**
 * Stores an uploaded photo: normalises rotation, writes `full` and `thumb`
 * renditions, and records the row. Identical bytes reuse the existing row so
 * re-uploading the same photo doesn't duplicate the closet.
 */
export async function saveImage(input: Buffer) {
  const db = await getDb();
  const sha256 = crypto.createHash("sha256").update(input).digest("hex");

  const [existing] = await db
    .select()
    .from(schema.images)
    .where(eq(schema.images.sha256, sha256))
    .limit(1);
  if (existing) return existing;

  await fs.mkdir(UPLOADS_DIR, { recursive: true });
  const id = nanoid(16);

  // Phone photos arrive sideways without this: the pixels are landscape and an
  // EXIF tag says how to turn them. `autoOrient()` applies that tag.
  const base = sharp(input, { failOn: "none" }).autoOrient();
  const meta = await base.metadata();
  // ...but metadata() still describes the stored pixels, so the dimensions to
  // record are the ones auto-orientation will actually produce.
  const width = meta.autoOrient?.width ?? meta.width ?? 0;
  const height = meta.autoOrient?.height ?? meta.height ?? 0;

  let bytes = 0;
  for (const variant of ["full", "thumb"] as const) {
    const out = await base
      .clone()
      .resize({ width: VARIANT_WIDTH[variant], withoutEnlargement: true })
      .webp({ quality: variant === "thumb" ? 78 : 88 })
      .toBuffer();
    await fs.writeFile(variantPath(id, variant), out);
    if (variant === "full") bytes = out.length;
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
      createdAt: Math.floor(Date.now() / 1000),
    })
    .returning();

  return row;
}

export async function readVariant(id: string, variant: Variant): Promise<Buffer | null> {
  try {
    return await fs.readFile(variantPath(id, variant));
  } catch {
    return null;
  }
}

export async function writeVariant(id: string, variant: Variant, data: Buffer) {
  await fs.mkdir(UPLOADS_DIR, { recursive: true });
  await fs.writeFile(variantPath(id, variant), data);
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
