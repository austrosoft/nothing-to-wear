/**
 * Suitcases (migration 023) and the outfits beta's one-shot loader.
 *
 * Every read and write is scoped by `currentAccountId()`, which throws when no
 * session resolves — the same boundary as every other repository. A suitcase
 * id from another closet is indistinguishable from one that does not exist:
 * each function returns null/false and the route answers 404.
 *
 * A suitcase NEVER owns an outfit. Deleting one removes its membership rows
 * and its pack ticks (cascade) and nothing else.
 */
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import { getDb } from "@/lib/db";
import { currentAccountId } from "@/lib/accounts";
import * as t from "@/lib/db/schema";
import { CATEGORIES, isLayer, OUTFIT_SLOTS, type Category, type OutfitSlot, type WearType } from "@/lib/taxonomy";
import type { BetaLook, BetaPiece, BetaSuitcase } from "./beta";
import { findPreviews, previewSignature } from "./previews";

const now = () => Math.floor(Date.now() / 1000);

export interface Suitcase {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

async function ownedSuitcase(id: string, accountId: string) {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(t.suitcases)
    .where(and(eq(t.suitcases.id, id), eq(t.suitcases.accountId, accountId)))
    .limit(1);
  return row ?? null;
}

export async function createSuitcase(name: string): Promise<Suitcase> {
  const db = await getDb();
  const accountId = await currentAccountId();
  const at = now();
  const row = { id: nanoid(12), accountId, name: name.trim(), createdAt: at, updatedAt: at };
  await db.insert(t.suitcases).values(row);
  return { id: row.id, name: row.name, createdAt: at, updatedAt: at };
}

export async function renameSuitcase(id: string, name: string): Promise<Suitcase | null> {
  const db = await getDb();
  const accountId = await currentAccountId();
  const [row] = await db
    .update(t.suitcases)
    .set({ name: name.trim(), updatedAt: now() })
    // Scoped in the WHERE, so a foreign id writes nothing rather than writing
    // and then 404ing (the bug updateOutfit once had).
    .where(and(eq(t.suitcases.id, id), eq(t.suitcases.accountId, accountId)))
    .returning();
  return row ? { id: row.id, name: row.name, createdAt: row.createdAt, updatedAt: row.updatedAt } : null;
}

/** Deletes the suitcase, its membership rows and its ticks. Never an outfit. */
export async function deleteSuitcase(id: string): Promise<boolean> {
  const db = await getDb();
  const accountId = await currentAccountId();
  const rows = await db
    .delete(t.suitcases)
    .where(and(eq(t.suitcases.id, id), eq(t.suitcases.accountId, accountId)))
    .returning({ id: t.suitcases.id });
  return rows.length > 0;
}

/** Every suitcase in this closet, newest first, with active-look counts. */
export async function listSuitcases(): Promise<(Suitcase & { outfitIds: string[] })[]> {
  const db = await getDb();
  const accountId = await currentAccountId();
  const rows = await db
    .select()
    .from(t.suitcases)
    .where(eq(t.suitcases.accountId, accountId))
    .orderBy(desc(t.suitcases.createdAt));
  if (!rows.length) return [];

  const links = await db
    .select({ suitcaseId: t.suitcaseOutfits.suitcaseId, outfitId: t.suitcaseOutfits.outfitId })
    .from(t.suitcaseOutfits)
    .innerJoin(t.outfits, eq(t.outfits.id, t.suitcaseOutfits.outfitId))
    .where(
      and(
        inArray(
          t.suitcaseOutfits.suitcaseId,
          rows.map((r) => r.id),
        ),
        // Archived looks are out of every beta list, suitcases included.
        isNull(t.outfits.archivedAt),
        eq(t.outfits.accountId, accountId),
      ),
    )
    .orderBy(desc(t.suitcaseOutfits.addedAt));

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    outfitIds: links.filter((l) => l.suitcaseId === r.id).map((l) => l.outfitId),
  }));
}

export interface SuitcaseDetail extends Suitcase {
  outfitIds: string[];
  packed: string[];
  /** outfit id → its day, YYYY-MM-DD. Looks with no day yet are absent. */
  days: Record<string, string>;
}

export async function getSuitcase(id: string): Promise<SuitcaseDetail | null> {
  const accountId = await currentAccountId();
  const row = await ownedSuitcase(id, accountId);
  if (!row) return null;
  const db = await getDb();
  const links = await db
    .select({ outfitId: t.suitcaseOutfits.outfitId, day: t.suitcaseOutfits.plannedDate })
    .from(t.suitcaseOutfits)
    .innerJoin(t.outfits, eq(t.outfits.id, t.suitcaseOutfits.outfitId))
    .where(and(eq(t.suitcaseOutfits.suitcaseId, id), isNull(t.outfits.archivedAt)))
    .orderBy(desc(t.suitcaseOutfits.addedAt));
  const packed = await db
    .select({ itemId: t.suitcasePacked.itemId })
    .from(t.suitcasePacked)
    .where(eq(t.suitcasePacked.suitcaseId, id));
  return {
    id: row.id,
    name: row.name,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    outfitIds: links.map((l) => l.outfitId),
    packed: packed.map((p) => p.itemId),
    days: Object.fromEntries(links.flatMap((l) => (l.day ? [[l.outfitId, l.day]] : []))),
  };
}

/** The suitcases one outfit is in. Null when the outfit is not this closet's. */
export async function suitcasesForOutfit(outfitId: string): Promise<string[] | null> {
  const db = await getDb();
  const accountId = await currentAccountId();
  const [outfit] = await db
    .select({ id: t.outfits.id })
    .from(t.outfits)
    .where(and(eq(t.outfits.id, outfitId), eq(t.outfits.accountId, accountId)))
    .limit(1);
  if (!outfit) return null;
  const rows = await db
    .select({ suitcaseId: t.suitcaseOutfits.suitcaseId })
    .from(t.suitcaseOutfits)
    .innerJoin(t.suitcases, eq(t.suitcases.id, t.suitcaseOutfits.suitcaseId))
    .where(and(eq(t.suitcaseOutfits.outfitId, outfitId), eq(t.suitcases.accountId, accountId)));
  return rows.map((r) => r.suitcaseId);
}

/**
 * Puts one outfit in exactly these suitcases: added where missing, removed
 * where no longer listed. "not-found" when the outfit or ANY named suitcase is
 * not this closet's — checked before anything is written, so a request mixing
 * her suitcase with a stranger's changes nothing.
 */
export async function setOutfitSuitcases(
  outfitId: string,
  suitcaseIds: string[],
): Promise<string[] | "not-found"> {
  const db = await getDb();
  const accountId = await currentAccountId();
  const current = await suitcasesForOutfit(outfitId);
  if (current === null) return "not-found";

  const wanted = [...new Set(suitcaseIds)];
  if (wanted.length) {
    const owned = await db
      .select({ id: t.suitcases.id })
      .from(t.suitcases)
      .where(and(inArray(t.suitcases.id, wanted), eq(t.suitcases.accountId, accountId)));
    if (owned.length !== wanted.length) return "not-found";
  }

  const add = wanted.filter((id) => !current.includes(id));
  const remove = current.filter((id) => !wanted.includes(id));
  const at = now();
  if (add.length) {
    await db
      .insert(t.suitcaseOutfits)
      .values(add.map((suitcaseId) => ({ suitcaseId, outfitId, addedAt: at })))
      .onConflictDoNothing();
  }
  if (remove.length) {
    await db
      .delete(t.suitcaseOutfits)
      .where(and(eq(t.suitcaseOutfits.outfitId, outfitId), inArray(t.suitcaseOutfits.suitcaseId, remove)));
  }
  if (add.length || remove.length) {
    await db
      .update(t.suitcases)
      .set({ updatedAt: at })
      .where(and(inArray(t.suitcases.id, [...add, ...remove]), eq(t.suitcases.accountId, accountId)));
  }
  return wanted;
}

/**
 * Puts exactly these looks in one suitcase — the suitcase's own "Add looks"
 * sheet. "not-found" when the suitcase or ANY named look is not this closet's,
 * checked before anything is written. Archived looks already in the suitcase
 * are left alone: the sheet never showed them, so it cannot have meant to
 * remove them.
 */
export async function setSuitcaseOutfits(
  suitcaseId: string,
  outfitIds: string[],
): Promise<string[] | "not-found"> {
  const db = await getDb();
  const accountId = await currentAccountId();
  if (!(await ownedSuitcase(suitcaseId, accountId))) return "not-found";

  const wanted = [...new Set(outfitIds)];
  if (wanted.length) {
    const owned = await db
      .select({ id: t.outfits.id })
      .from(t.outfits)
      .where(and(inArray(t.outfits.id, wanted), eq(t.outfits.accountId, accountId)));
    if (owned.length !== wanted.length) return "not-found";
  }

  const current = (
    await db
      .select({ outfitId: t.suitcaseOutfits.outfitId })
      .from(t.suitcaseOutfits)
      .innerJoin(t.outfits, eq(t.outfits.id, t.suitcaseOutfits.outfitId))
      .where(and(eq(t.suitcaseOutfits.suitcaseId, suitcaseId), isNull(t.outfits.archivedAt)))
  ).map((r) => r.outfitId);

  const add = wanted.filter((id) => !current.includes(id));
  const remove = current.filter((id) => !wanted.includes(id));
  const at = now();
  if (add.length) {
    await db
      .insert(t.suitcaseOutfits)
      .values(add.map((outfitId) => ({ suitcaseId, outfitId, addedAt: at })))
      .onConflictDoNothing();
  }
  if (remove.length) {
    await db
      .delete(t.suitcaseOutfits)
      .where(and(eq(t.suitcaseOutfits.suitcaseId, suitcaseId), inArray(t.suitcaseOutfits.outfitId, remove)));
  }
  if (add.length || remove.length) {
    await db.update(t.suitcases).set({ updatedAt: at }).where(eq(t.suitcases.id, suitcaseId));
  }
  return wanted;
}

/**
 * Puts one look in a suitcase on a day, or takes it off (null). False when the
 * suitcase is not this closet's or the look is not in it, so a day can never
 * put a look into a suitcase by itself.
 */
export async function setPlannedDay(suitcaseId: string, outfitId: string, day: string | null): Promise<boolean> {
  const db = await getDb();
  const accountId = await currentAccountId();
  if (!(await ownedSuitcase(suitcaseId, accountId))) return false;
  const rows = await db
    .update(t.suitcaseOutfits)
    .set({ plannedDate: day })
    .where(and(eq(t.suitcaseOutfits.suitcaseId, suitcaseId), eq(t.suitcaseOutfits.outfitId, outfitId)))
    .returning({ outfitId: t.suitcaseOutfits.outfitId });
  return rows.length > 0;
}

/** Ticks or unticks one garment on a suitcase's pack list. */
export async function setPacked(suitcaseId: string, itemId: string, packed: boolean): Promise<boolean> {
  const db = await getDb();
  const accountId = await currentAccountId();
  if (!(await ownedSuitcase(suitcaseId, accountId))) return false;
  const [item] = await db
    .select({ id: t.items.id })
    .from(t.items)
    .where(and(eq(t.items.id, itemId), eq(t.items.accountId, accountId)))
    .limit(1);
  if (!item) return false;

  if (packed) {
    await db.insert(t.suitcasePacked).values({ suitcaseId, itemId, packedAt: now() }).onConflictDoNothing();
  } else {
    await db
      .delete(t.suitcasePacked)
      .where(and(eq(t.suitcasePacked.suitcaseId, suitcaseId), eq(t.suitcasePacked.itemId, itemId)));
  }
  return true;
}

const asSlot = (s: string): OutfitSlot => (OUTFIT_SLOTS as readonly string[]).includes(s) ? (s as OutfitSlot) : "accessory";
const asCategory = (c: string): Category => (CATEGORIES as readonly string[]).includes(c) ? (c as Category) : "other";

/**
 * Every active look in this closet, shaped for the beta's screens, plus the
 * suitcases — in a fixed handful of queries rather than one per piece
 * (`listOutfits` resolves each piece through `getItem`).
 */
export async function loadBeta(): Promise<{ looks: BetaLook[]; suitcases: BetaSuitcase[] }> {
  const db = await getDb();
  const accountId = await currentAccountId();

  const outfits = await db
    .select()
    .from(t.outfits)
    .where(and(eq(t.outfits.accountId, accountId), isNull(t.outfits.archivedAt)))
    .orderBy(desc(t.outfits.createdAt));
  const ids = outfits.map((o) => o.id);

  const [pieceRows, noteRows, suitcases] = await Promise.all([
    ids.length
      ? db
          .select({
            outfitId: t.outfitItems.outfitId,
            sortOrder: t.outfitItems.sortOrder,
            slot: t.outfitItems.slot,
            itemId: t.items.id,
            name: t.items.name,
            brand: t.items.brand,
            category: t.items.category,
            subcategory: t.items.subcategory,
            warmth: t.items.warmth,
            wearType: t.items.wearType,
            primaryImageId: t.items.primaryImageId,
          })
          .from(t.outfitItems)
          .innerJoin(t.items, eq(t.items.id, t.outfitItems.itemId))
          .where(and(inArray(t.outfitItems.outfitId, ids), eq(t.items.accountId, accountId)))
          .orderBy(t.outfitItems.sortOrder)
      : Promise.resolve([]),
    ids.length
      ? db
          .select({ outfitId: t.wears.outfitId, note: t.wears.note })
          .from(t.wears)
          .where(eq(t.wears.accountId, accountId))
      : Promise.resolve([]),
    listSuitcases(),
  ]);

  // A garment with no primary image falls back to its first photo.
  const noPrimary = [...new Set(pieceRows.filter((p) => !p.primaryImageId).map((p) => p.itemId))];
  const firstImage = new Map<string, string>();
  if (noPrimary.length) {
    const imgs = await db
      .select({ itemId: t.itemImages.itemId, imageId: t.itemImages.imageId })
      .from(t.itemImages)
      .where(inArray(t.itemImages.itemId, noPrimary))
      .orderBy(t.itemImages.sortOrder);
    for (const img of imgs) if (!firstImage.has(img.itemId)) firstImage.set(img.itemId, img.imageId);
  }

  const piecesBy = new Map<string, BetaPiece[]>();
  for (const p of pieceRows) {
    const list = piecesBy.get(p.outfitId) ?? [];
    list.push({
      itemId: p.itemId,
      name: p.name,
      brand: p.brand,
      category: asCategory(p.category),
      slot: asSlot(p.slot),
      layer: isLayer(p),
      warmth: p.warmth,
      wearType: (p.wearType as WearType | null) ?? null,
      imageId: p.primaryImageId ?? firstImage.get(p.itemId) ?? null,
    });
    piecesBy.set(p.outfitId, list);
  }
  const notesBy = new Map<string, string[]>();
  for (const n of noteRows) {
    if (!n.note) continue;
    const list = notesBy.get(n.outfitId) ?? [];
    list.push(n.note);
    notesBy.set(n.outfitId, list);
  }
  const suitcasesBy = new Map<string, string[]>();
  for (const s of suitcases) {
    for (const outfitId of s.outfitIds) {
      suitcasesBy.set(outfitId, [...(suitcasesBy.get(outfitId) ?? []), s.id]);
    }
  }

  // Kept "on you" previews (026), by the SET of pieces — one query for all.
  const previews = await findPreviews(
    accountId,
    outfits.map((o) => previewSignature((piecesBy.get(o.id) ?? []).map((p) => p.itemId))),
  );

  const looks: BetaLook[] = outfits.map((o) => ({
    id: o.id,
    name: o.name,
    source: o.source,
    wearCount: o.wearCount,
    lastWornAt: o.lastWornAt,
    createdAt: o.createdAt,
    pieces: piecesBy.get(o.id) ?? [],
    notes: notesBy.get(o.id) ?? [],
    asked: o.occasion?.trim() || null,
    suitcaseIds: suitcasesBy.get(o.id) ?? [],
    previewImageId: previews.get(previewSignature((piecesBy.get(o.id) ?? []).map((p) => p.itemId)))?.imageId ?? null,
  }));

  const byId = new Map(looks.map((l) => [l.id, l]));
  const betaSuitcases: BetaSuitcase[] = suitcases.map((s) => {
    // The cover: the first piece of each look, then the second, … up to four
    // distinct garments, so a suitcase of two looks still shows two of each.
    const cover: string[] = [];
    const lists = s.outfitIds.map((id) => byId.get(id)?.pieces ?? []);
    for (let i = 0; cover.length < 4 && lists.some((l) => l.length > i); i++) {
      for (const list of lists) {
        const img = list[i]?.imageId;
        if (img && !cover.includes(img) && cover.length < 4) cover.push(img);
      }
    }
    return { id: s.id, name: s.name, lookCount: s.outfitIds.length, cover };
  });

  return { looks, suitcases: betaSuitcases };
}
