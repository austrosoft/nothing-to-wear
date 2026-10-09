/**
 * Kept look previews (preview-01, migration 026). SERVER ONLY — the database.
 *
 * "Any outfit (either saved or generated) has a button to 'preview how I
 * look' which then saves it for future (you can always regenerate)."
 *
 * A preview belongs to a SET of garments, not to an outfit row: the key is
 * `lookSignature()`, so the stylist's look and the outfit she saves from it
 * — or any other saved outfit with the same pieces — show the same picture.
 * Every read here is scoped to one account by the caller's id; nothing looks
 * a signature up across closets.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { lookSignature } from "@/lib/ai/stylist-alpha-types";
import { deleteImage, imageInUse } from "@/lib/storage/images";
import { TRYON_CORE, type TryOnCore } from "@/lib/taxonomy";

/** The set's key: duplicates dropped, then `lookSignature`'s sort-and-join. */
export function previewSignature(itemIds: string[]): string {
  return lookSignature([...new Set(itemIds)].map((itemId) => ({ itemId })));
}

export interface StoredPreview {
  id: string;
  imageId: string;
  personImageId: string | null;
  model: string;
  /** TRYON_FILLERS keys. */
  filled: TryOnCore[];
  createdAt: number;
}

function parseFilled(raw: string): TryOnCore[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is TryOnCore => (TRYON_CORE as readonly string[]).includes(x)) : [];
  } catch {
    return [];
  }
}

function toStored(row: typeof t.lookPreviews.$inferSelect): StoredPreview {
  return {
    id: row.id,
    imageId: row.imageId,
    personImageId: row.personImageId,
    model: row.model,
    filled: parseFilled(row.filled),
    createdAt: row.createdAt,
  };
}

export async function findPreview(accountId: string, signature: string): Promise<StoredPreview | null> {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(t.lookPreviews)
    .where(and(eq(t.lookPreviews.accountId, accountId), eq(t.lookPreviews.signature, signature)))
    .limit(1);
  return row ? toStored(row) : null;
}

/** Many at once, for a list of looks. Keyed by signature. */
export async function findPreviews(accountId: string, signatures: string[]): Promise<Map<string, StoredPreview>> {
  const out = new Map<string, StoredPreview>();
  const unique = [...new Set(signatures)].filter(Boolean);
  if (!unique.length) return out;
  const db = await getDb();
  const rows = await db
    .select()
    .from(t.lookPreviews)
    .where(and(eq(t.lookPreviews.accountId, accountId), inArray(t.lookPreviews.signature, unique)));
  for (const r of rows) out.set(r.signature, toStored(r));
  return out;
}

/**
 * Keeps `imageId` as THE preview of this set, replacing any earlier one. The
 * earlier picture is deleted unless something else still uses it — uploads
 * are deduped within a closet, so it may be another preview's too.
 */
export async function keepPreview(
  accountId: string,
  signature: string,
  values: { imageId: string; personImageId: string | null; model: string; filled: TryOnCore[] },
): Promise<StoredPreview> {
  const db = await getDb();
  const previous = await findPreview(accountId, signature);
  const now = Math.floor(Date.now() / 1000);
  const set = {
    imageId: values.imageId,
    personImageId: values.personImageId,
    model: values.model,
    filled: JSON.stringify(values.filled),
    createdAt: now,
  };
  await db
    .insert(t.lookPreviews)
    .values({ id: nanoid(16), accountId, signature, ...set })
    .onConflictDoUpdate({ target: [t.lookPreviews.accountId, t.lookPreviews.signature], set });
  if (previous && previous.imageId !== values.imageId && !(await imageInUse(previous.imageId))) {
    await deleteImage(previous.imageId);
  }
  const kept = await findPreview(accountId, signature);
  if (!kept) throw new Error("look preview vanished after it was written");
  return kept;
}

/**
 * A garment left the closet: every preview of a set that held it describes a
 * look that can no longer exist. Its rows go, and their pictures with them
 * unless something else uses them.
 */
export async function forgetPreviewsWithItem(accountId: string, itemId: string): Promise<number> {
  const db = await getDb();
  const rows = await db
    .select({ id: t.lookPreviews.id, imageId: t.lookPreviews.imageId })
    .from(t.lookPreviews)
    .where(
      and(
        eq(t.lookPreviews.accountId, accountId),
        // Signatures are ids joined by "+"; ids are nanoids, which never contain
        // one. instr, not LIKE: nanoids can contain "_", LIKE's wildcard.
        sql`instr('+' || ${t.lookPreviews.signature} || '+', ${`+${itemId}+`}) > 0`,
      ),
    );
  if (!rows.length) return 0;
  await db.delete(t.lookPreviews).where(inArray(t.lookPreviews.id, rows.map((r) => r.id)));
  for (const r of rows) if (!(await imageInUse(r.imageId))) await deleteImage(r.imageId);
  return rows.length;
}

/**
 * An outfit was deleted: its set's picture goes too, unless another outfit of
 * hers still holds exactly those pieces (outfit-edit-01). Same picture rule as
 * everywhere else here — the image file only goes when nothing uses it.
 */
export async function forgetPreviewIfUnheld(accountId: string, signature: string): Promise<boolean> {
  const db = await getDb();
  const held = await db
    .select({ outfitId: t.outfitItems.outfitId, itemId: t.outfitItems.itemId })
    .from(t.outfitItems)
    .innerJoin(t.outfits, eq(t.outfits.id, t.outfitItems.outfitId))
    .where(eq(t.outfits.accountId, accountId));
  const sets = new Map<string, string[]>();
  for (const r of held) sets.set(r.outfitId, [...(sets.get(r.outfitId) ?? []), r.itemId]);
  for (const ids of sets.values()) if (previewSignature(ids) === signature) return false;

  const preview = await findPreview(accountId, signature);
  if (!preview) return false;
  await db.delete(t.lookPreviews).where(eq(t.lookPreviews.id, preview.id));
  if (!(await imageInUse(preview.imageId))) await deleteImage(preview.imageId);
  return true;
}
