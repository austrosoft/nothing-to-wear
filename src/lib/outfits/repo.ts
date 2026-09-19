import { and, desc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { getDb } from "@/lib/db";
import { currentAccountId } from "@/lib/accounts";
import * as t from "@/lib/db/schema";
import type { OutfitRow } from "@/lib/db/schema";
import type { OutfitSlot } from "@/lib/taxonomy";
import { getItem, type Item } from "@/lib/items/repo";
import { DuplicatePieceError, isUniqueConstraintError } from "@/lib/errors";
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

/**
 * `outfit_items` is keyed on (outfit_id, item_id), so the same garment twice in
 * one outfit is a primary-key violation — which SQLite reports as an opaque
 * constraint failure and which therefore used to surface as a 500.
 *
 * The guard lives here, at the one place the table is written, rather than in a
 * route schema: `/api/outfits` validated it and `/api/style` did not, and the
 * unguarded one is the path the stylist UI actually uses. Anything that writes
 * pieces from now on inherits this.
 */
function assertNoDuplicatePieces(pieces: OutfitPiece[]) {
  const seen = new Set<string>();
  for (const piece of pieces) {
    if (seen.has(piece.itemId)) throw new DuplicatePieceError(piece.itemId);
    seen.add(piece.itemId);
  }
}

/**
 * The only writer of `outfit_items`. Checks first — so a rejected outfit never
 * leaves a half-written row behind — and still translates a constraint failure
 * from the database, in case one arrives by a route this code cannot see.
 */
async function insertPieces(
  db: Awaited<ReturnType<typeof getDb>>,
  outfitId: string,
  pieces: OutfitPiece[],
) {
  assertNoDuplicatePieces(pieces);
  if (!pieces.length) return;

  try {
    await db.insert(t.outfitItems).values(
      pieces.map((piece, i) => ({
        outfitId,
        itemId: piece.itemId,
        slot: piece.slot,
        sortOrder: piece.sortOrder ?? i,
        styleNote: piece.styleNote ?? null,
      })),
    );
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new DuplicatePieceError(pieces[0].itemId, err instanceof Error ? err.message : undefined);
    }
    throw err;
  }
}

export async function createOutfit(input: OutfitInput): Promise<Outfit> {
  const db = await getDb();
  const now = Math.floor(Date.now() / 1000);
  const id = nanoid(12);

  // An outfit lands in whichever closet is being looked at.
  const accountId = await currentAccountId();

  // Before the outfit row exists: a rejected outfit should leave nothing.
  assertNoDuplicatePieces(input.pieces);

  await db.insert(t.outfits).values({
    id,
    accountId,
    name: input.name,
    occasion: input.occasion ?? null,
    rationale: input.rationale ?? null,
    notes: input.notes ?? null,
    source: input.source ?? "manual",
    createdAt: now,
    updatedAt: now,
  });

  await insertPieces(db, id, input.pieces);

  const outfit = await getOutfit(id);
  if (!outfit) throw new Error("outfit vanished immediately after creation");
  return outfit;
}

export async function getOutfit(id: string): Promise<Outfit | null> {
  const db = await getDb();
  const accountId = await currentAccountId();
  const [row] = await db
    .select()
    .from(t.outfits)
    .where(and(eq(t.outfits.id, id), eq(t.outfits.accountId, accountId)))
    .limit(1);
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
  const accountId = await currentAccountId();
  const rows = await db
    .select()
    .from(t.outfits)
    .where(eq(t.outfits.accountId, accountId))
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
    // Checked before the delete, so a rejected edit cannot empty the outfit.
    assertNoDuplicatePieces(pieces);
    await db.delete(t.outfitItems).where(eq(t.outfitItems.outfitId, id));
    await insertPieces(db, id, pieces);
  }

  return getOutfit(id);
}

export async function deleteOutfit(id: string): Promise<boolean> {
  const db = await getDb();
  const rows = await db.delete(t.outfits).where(eq(t.outfits.id, id)).returning();
  return rows.length > 0;
}

/**
 * Records a wearing: a row in the log, and the counters bumped.
 *
 * Both, not one. `wear_count` is what every existing screen reads and what the
 * closet sorts by; `wears` is the thing that can hold "boots too heavy with
 * this". Deriving the count from the table would be tidier and would also
 * rewrite history — outfits worn before the log existed have a count and no
 * rows, and that gap is honest rather than a bug to paper over.
 *
 * `note` is what she would change next time, and it is asked for with that
 * question rather than as "notes": a blank box gets nothing, and "what would
 * you change?" gets instructions.
 */
export type WearVerdict = "up" | "down";

/**
 * `verdict` is a TEXT column, so the database's type for it is `string` and an
 * older row could hold anything. Narrowing at every read rather than casting
 * at the UI keeps that widening honest in one place.
 */
function asVerdict(value: string | null): WearVerdict | null {
  return value === "up" || value === "down" ? value : null;
}

export async function markWorn(
  id: string,
  options: { note?: string | null; wornOn?: string; verdict?: WearVerdict | null } = {},
): Promise<void> {
  const db = await getDb();
  const now = Math.floor(Date.now() / 1000);
  const accountId = await currentAccountId();

  // Scoped: an id alone must not let one closet log a wearing onto another's
  // outfit, which would then feed that stranger's note into her stylist.
  const [outfit] = await db
    .select({ id: t.outfits.id })
    .from(t.outfits)
    .where(and(eq(t.outfits.id, id), eq(t.outfits.accountId, accountId)))
    .limit(1);
  if (!outfit) return;

  await db.insert(t.wears).values({
    id: nanoid(12),
    outfitId: id,
    // Her local day is not knowable on the server, so the caller may pass one.
    wornOn: options.wornOn ?? new Date().toISOString().slice(0, 10),
    note: options.note?.trim() || null,
    verdict: options.verdict ?? null,
    createdAt: now,
    accountId,
  });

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

export interface WearNote {
  wornOn: string;
  outfitName: string;
  /** Null when the only thing she gave that day was a thumb. */
  note: string | null;
  verdict: WearVerdict | null;
}

/**
 * What she has said about recent outfits, newest first.
 *
 * RECENCY, NOT SIMILARITY, and that is a deviation from the spec worth stating.
 * The suggestion was to retrieve by garment overlap — exact, indexed, free —
 * and it is the right answer for "notes about outfits like THIS one". It is
 * the wrong answer here: at proposal time the stylist has a catalogue of up to
 * 120 garments and no proposal yet, so "overlaps the candidates" matches
 * almost everything and filters nothing.
 *
 * A recency window is also the mitigation for the trap in that same spec: fed
 * back forever, "too warm" would quietly retire a jumper and nobody would know
 * why. A window decays on its own, and its size is one number somebody can see.
 */
export async function recentWearNotes(limit = 10): Promise<WearNote[]> {
  const db = await getDb();
  const accountId = await currentAccountId();

  const rows = await db
    .select({
      wornOn: t.wears.wornOn,
      note: t.wears.note,
      verdict: t.wears.verdict,
      outfitName: t.outfits.name,
    })
    .from(t.wears)
    .innerJoin(t.outfits, eq(t.outfits.id, t.wears.outfitId))
    .where(
      and(
        eq(t.wears.accountId, accountId),
        // EITHER signal, not both. A thumb with no sentence is the common
        // case and is the whole reason the thumb exists — requiring a note
        // here would silently throw away most of what she actually gives.
        or(isNotNull(t.wears.note), isNotNull(t.wears.verdict)),
      ),
    )
    .orderBy(desc(t.wears.wornOn), desc(t.wears.createdAt))
    .limit(limit);

  return rows.map((r) => ({
    wornOn: r.wornOn,
    outfitName: r.outfitName,
    note: r.note,
    verdict: asVerdict(r.verdict),
  }));
}

/**
 * Forget the lot: every wear row in this closet, gone.
 *
 * SEPARATE FROM THE SETTING, DELIBERATELY. "Start from scratch" is two
 * different wishes and conflating them would be the expensive kind of bug.
 * Not wanting the stylist to use the feedback this morning is a setting, it is
 * reversible, and it keeps the history — which is the asset the whole feature
 * exists to build. This is the other one, and it means what it says: the app's
 * rule is that delete deletes, the same way removing a garment already takes
 * its photos and its analyses.
 *
 * `wear_count` and `last_worn_at` on the outfits are left alone. They are the
 * counters, they predate the log, and zeroing them would erase how often she
 * has worn something as a side-effect of clearing what she said about it.
 */
/** How many wearings this closet has logged — what the delete control counts. */
export async function countWears(): Promise<number> {
  const db = await getDb();
  const accountId = await currentAccountId();
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(t.wears)
    .where(eq(t.wears.accountId, accountId));
  return Number(row?.n ?? 0);
}

export async function forgetWearHistory(): Promise<number> {
  const db = await getDb();
  const accountId = await currentAccountId();
  const rows = await db.select({ id: t.wears.id }).from(t.wears).where(eq(t.wears.accountId, accountId));
  if (rows.length) await db.delete(t.wears).where(eq(t.wears.accountId, accountId));
  return rows.length;
}

/**
 * Her own most-used wear notes, as quick-pick chips.
 *
 * BUILT FROM HER NOTES, NEVER FROM A FIXED LIST, and that is the whole design.
 * His idea was "later we can kind of recommend things so that we get a sense.
 * It was like, didn't like the colors, was too warm, wrong weather, didn't go
 * with my hairstyle" — and that last one is the argument against writing the
 * list ourselves. "Didn't go with my hairstyle" is on nobody's taxonomy and is
 * exactly the kind of note that makes this data worth keeping. A fixed set
 * biases what she reports: she picks the nearest offered reason instead of the
 * true one, and the record quietly becomes our categories rather than her
 * judgement.
 *
 * So it is NOT in taxonomy.ts and that rule does not apply here. Categories,
 * seasons and slots are a closed vocabulary defined once; this is a
 * most-recently-used shortcut computed from `wears.note`, and it is a
 * different kind of thing.
 *
 * It returns nothing for the first few weeks, because there is nothing to
 * derive it from. That is correct: the chips are a shortcut past typing, and
 * there is no shortcut until she has typed.
 *
 * Only SHORT notes become chips. A chip is a label; a two-sentence note in one
 * is the styling-tip bug again — truncating advice is worse than not offering
 * it, and a long note is not something she will want to repeat verbatim anyway.
 */
export async function noteSuggestions(limit = 6): Promise<string[]> {
  const db = await getDb();
  const accountId = await currentAccountId();

  const rows = await db
    .select({ note: t.wears.note, createdAt: t.wears.createdAt })
    .from(t.wears)
    .where(and(eq(t.wears.accountId, accountId), isNotNull(t.wears.note)))
    .orderBy(desc(t.wears.createdAt))
    .limit(200);

  // Most used first, ties broken by most recent — which is what the ordering
  // above already gives, because insertion order into a Map is preserved.
  const counts = new Map<string, { text: string; n: number }>();
  for (const row of rows) {
    const text = row.note?.trim();
    if (!text || text.length > CHIP_MAX_CHARS) continue;
    const key = text.toLowerCase();
    const seen = counts.get(key);
    if (seen) seen.n += 1;
    else counts.set(key, { text, n: 1 });
  }

  return [...counts.values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, limit)
    .map((entry) => entry.text);
}

/** A chip is a label. Anything longer is a sentence and belongs in the field. */
const CHIP_MAX_CHARS = 40;

/** Every wearing of one outfit, newest first — the log on its own screen. */
export async function wearsFor(outfitId: string) {
  const db = await getDb();
  const accountId = await currentAccountId();
  const rows = await db
    .select()
    .from(t.wears)
    .where(and(eq(t.wears.outfitId, outfitId), eq(t.wears.accountId, accountId)))
    .orderBy(desc(t.wears.wornOn), desc(t.wears.createdAt));

  return rows.map((row) => ({ ...row, verdict: asVerdict(row.verdict) }));
}
