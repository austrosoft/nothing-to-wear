import { desc, eq, inArray, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import type { OutfitRow } from "@/lib/db/schema";
import type { OutfitSlot } from "@/lib/taxonomy";
import { getItem, type Item } from "@/lib/items/repo";
import type { BoardItem } from "@/lib/render/types";

export interface OutfitPiece {
  itemId: string;
  slot: OutfitSlot;
  styleNote?: string | null;
  sortOrder?: number;
}

/** An outfit with its pieces resolved to full items. */
export interface Outfit extends OutfitRow {
  pieces: (OutfitPiece & { item: Item })[];
}

export interface OutfitInput {
  name: string;
  occasion?: string | null;
  rationale?: string | null;
  notes?: string | null;
  source?: "manual" | "ai";
  pieces: OutfitPiece[];
}

export async function createOutfit(input: OutfitInput): Promise<Outfit> {
  const db = await getDb();
  const now = Math.floor(Date.now() / 1000);
  const id = nanoid(12);

  await db.insert(t.outfits).values({
    id,
    name: input.name,
    occasion: input.occasion ?? null,
    rationale: input.rationale ?? null,
    notes: input.notes ?? null,
    source: input.source ?? "manual",
    createdAt: now,
    updatedAt: now,
  });

  if (input.pieces.length) {
    await db.insert(t.outfitItems).values(
      input.pieces.map((piece, i) => ({
        outfitId: id,
        itemId: piece.itemId,
        slot: piece.slot,
        sortOrder: piece.sortOrder ?? i,
        styleNote: piece.styleNote ?? null,
      })),
    );
  }

  const outfit = await getOutfit(id);
  if (!outfit) throw new Error("outfit vanished immediately after creation");
  return outfit;
}

export async function getOutfit(id: string): Promise<Outfit | null> {
  const db = await getDb();
  const [row] = await db.select().from(t.outfits).where(eq(t.outfits.id, id)).limit(1);
  if (!row) return null;

  const links = await db
    .select()
    .from(t.outfitItems)
    .where(eq(t.outfitItems.outfitId, id))
    .orderBy(t.outfitItems.sortOrder);

  const items = await Promise.all(links.map((l) => getItem(l.itemId)));

  return {
    ...row,
    pieces: links
      .map((link, i) => {
        const item = items[i];
        // An item deleted from the closet leaves the outfit incomplete rather
        // than broken — drop the piece and keep the rest of the look.
        return item
          ? {
              itemId: link.itemId,
              slot: link.slot as OutfitSlot,
              styleNote: link.styleNote,
              sortOrder: link.sortOrder,
              item,
            }
          : null;
      })
      .filter((p) => p !== null),
  };
}

export async function listOutfits(limit = 100): Promise<Outfit[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(t.outfits)
    .orderBy(desc(t.outfits.createdAt))
    .limit(limit);

  const full = await Promise.all(rows.map((r) => getOutfit(r.id)));
  return full.filter((o) => o !== null);
}

export async function updateOutfit(
  id: string,
  patch: Partial<Pick<OutfitRow, "name" | "occasion" | "notes" | "rating">> & {
    pieces?: OutfitPiece[];
  },
): Promise<Outfit | null> {
  const db = await getDb();
  const { pieces, ...fields } = patch;

  const [row] = await db
    .update(t.outfits)
    .set({ ...fields, updatedAt: Math.floor(Date.now() / 1000) })
    .where(eq(t.outfits.id, id))
    .returning();
  if (!row) return null;

  if (pieces) {
    await db.delete(t.outfitItems).where(eq(t.outfitItems.outfitId, id));
    if (pieces.length) {
      await db.insert(t.outfitItems).values(
        pieces.map((piece, i) => ({
          outfitId: id,
          itemId: piece.itemId,
          slot: piece.slot,
          sortOrder: piece.sortOrder ?? i,
          styleNote: piece.styleNote ?? null,
        })),
      );
    }
  }

  return getOutfit(id);
}

export async function deleteOutfit(id: string): Promise<boolean> {
  const db = await getDb();
  const rows = await db.delete(t.outfits).where(eq(t.outfits.id, id)).returning();
  return rows.length > 0;
}

/** Bumps wear tracking for an outfit and every piece in it. */
export async function markWorn(id: string): Promise<void> {
  const db = await getDb();
  const now = Math.floor(Date.now() / 1000);

  const links = await db.select().from(t.outfitItems).where(eq(t.outfitItems.outfitId, id));
  await db
    .update(t.outfits)
    .set({ wearCount: sql`${t.outfits.wearCount} + 1`, lastWornAt: now })
    .where(eq(t.outfits.id, id));

  if (links.length) {
    await db
      .update(t.items)
      .set({ wearCount: sql`${t.items.wearCount} + 1`, lastWornAt: now })
      .where(
        inArray(
          t.items.id,
          links.map((l) => l.itemId),
        ),
      );
  }
}

/** Shapes an outfit for the board renderer. */
export function toBoardItems(outfit: Outfit): BoardItem[] {
  return outfit.pieces.map((piece) => ({
    itemId: piece.itemId,
    imageId: piece.item.primaryImageId ?? piece.item.imageIds[0] ?? null,
    slot: piece.slot,
    name: piece.item.name,
    styleNote: piece.styleNote,
  }));
}
