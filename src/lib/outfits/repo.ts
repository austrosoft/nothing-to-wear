import { and, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { getDb } from "@/lib/db";
import { currentAccountId } from "@/lib/accounts";
import * as t from "@/lib/db/schema";
import type { OutfitRow } from "@/lib/db/schema";
import { isLayer, type OutfitSlot } from "@/lib/taxonomy";
import { getItem, type Item } from "@/lib/items/repo";
import { DuplicatePieceError, isUniqueConstraintError } from "@/lib/errors";
import type { BoardItem } from "@/lib/render/types";
import { forgetPreviewIfUnheld, previewSignature } from "./previews";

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
    // The stylist's name is the stylist's until she changes it (migration
    // 028). A hand-built look's name is never rewritten, so it records nothing.
    nameBy: input.source === "ai" ? "ai" : null,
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

/**
 * Which outfits a list shows.
 *
 * `active` is the DEFAULT on purpose: anything that lists or suggests saved
 * outfits (the gallery, Mix & match's recent looks, `GET /api/outfits`) should
 * not bring back a look she put away. A caller that genuinely wants history —
 * the stylist's "have these been worn together" check — has to ask for `all`
 * by name, which is where its comment explains why.
 */
export type OutfitScope = "active" | "archived" | "all";

export async function listOutfits(limit = 100, scope: OutfitScope = "active"): Promise<Outfit[]> {
  const db = await getDb();
  const accountId = await currentAccountId();
  const archived =
    scope === "active"
      ? isNull(t.outfits.archivedAt)
      : scope === "archived"
        ? isNotNull(t.outfits.archivedAt)
        : undefined;
  const rows = await db
    .select()
    .from(t.outfits)
    .where(and(eq(t.outfits.accountId, accountId), archived))
    // The archive reads newest-put-away first: the one she just archived is
    // the one she is most likely to want back.
    .orderBy(scope === "archived" ? desc(t.outfits.archivedAt) : desc(t.outfits.createdAt))
    .limit(limit);

  const full = await Promise.all(rows.map((r) => getOutfit(r.id)));
  return full.filter((o) => o !== null);
}

export async function updateOutfit(
  id: string,
  patch: Partial<
    Pick<OutfitRow, "name" | "occasion" | "notes" | "rating" | "rationale" | "source" | "nameBy">
  > & {
    pieces?: OutfitPiece[];
  },
): Promise<Outfit | null> {
  const db = await getDb();
  const { pieces, ...fields } = patch;

  const [row] = await db
    .update(t.outfits)
    .set({ ...fields, updatedAt: Math.floor(Date.now() / 1000) })
    // Scoped. It was keyed on the id alone, so a PATCH naming another closet's
    // outfit WROTE to it and only then 404'd, when the scoped re-read found
    // nothing. An id is not a permission.
    .where(and(eq(t.outfits.id, id), eq(t.outfits.accountId, await currentAccountId())))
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

/**
 * Deletes an outfit for good (outfit-edit-01). Delete means delete: the
 * pieces list, every wearing and its note, and suitcase membership all go by
 * ON DELETE CASCADE (001, 010, 023). The garments stay in the closet.
 *
 * Its "on you" picture is keyed by the SET, not the row, and may be another
 * outfit's too — so it goes only when no other outfit of hers holds the same
 * pieces. (An unsaved stylist look has no row to check; it can make another.)
 */
export async function deleteOutfit(id: string): Promise<boolean> {
  const db = await getDb();
  const accountId = await currentAccountId();
  const links = await db
    .select({ itemId: t.outfitItems.itemId })
    .from(t.outfitItems)
    .innerJoin(t.outfits, eq(t.outfits.id, t.outfitItems.outfitId))
    .where(and(eq(t.outfitItems.outfitId, id), eq(t.outfits.accountId, accountId)));
  const rows = await db
    .delete(t.outfits)
    .where(and(eq(t.outfits.id, id), eq(t.outfits.accountId, accountId)))
    .returning();
  if (!rows.length) return false;
  if (links.length) {
    try {
      await forgetPreviewIfUnheld(accountId, previewSignature(links.map((l) => l.itemId)));
    } catch (err) {
      // The outfit is gone either way; a picture left behind is not a failure.
      console.warn("[outfits] preview cleanup after delete failed:", err instanceof Error ? err.message : err);
    }
  }
  return true;
}

/**
 * Puts an outfit away, or brings it back.
 *
 * AN ARCHIVE, NEVER A DELETE. "The delete shouldn't be a permanent delete, but
 * maybe into like an archive of past outfits. You can always go to the archive
 * and bring it back." So this touches one column: the pieces, the wear log,
 * the notes and the counters are exactly as they were, and bringing it back is
 * that column returning to NULL.
 *
 * `updated_at` is deliberately left alone — putting a look away is not an edit
 * to the look. Returns false for an id this closet does not own, which the
 * route turns into the same 404 as an id that does not exist.
 */
export async function setOutfitArchived(id: string, archived: boolean): Promise<boolean> {
  const db = await getDb();
  const accountId = await currentAccountId();
  const [row] = await db
    .select({ archivedAt: t.outfits.archivedAt })
    .from(t.outfits)
    .where(and(eq(t.outfits.id, id), eq(t.outfits.accountId, accountId)))
    .limit(1);
  if (!row) return false;

  // Archiving twice keeps the FIRST date: that is when she put it away.
  if (archived && row.archivedAt !== null) return true;

  await db
    .update(t.outfits)
    .set({ archivedAt: archived ? Math.floor(Date.now() / 1000) : null })
    .where(and(eq(t.outfits.id, id), eq(t.outfits.accountId, accountId)));
  return true;
}

/** How many outfits this closet has put away — what the archive entry counts. */
export async function countArchivedOutfits(): Promise<number> {
  const db = await getDb();
  const accountId = await currentAccountId();
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(t.outfits)
    .where(and(eq(t.outfits.accountId, accountId), isNotNull(t.outfits.archivedAt)));
  return Number(row?.n ?? 0);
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
 * "2026-09-19" as a timestamp, at MIDDAY UTC.
 *
 * `worn_on` is a day with no time in it and `last_worn_at` is a unix second,
 * so something has to choose an hour. Midnight would render as the previous
 * day for everyone west of UTC; midday renders correctly from UTC-11 to
 * UTC+11, which is everywhere anyone is wearing these clothes.
 */
function dayToSeconds(day: string | undefined): number | null {
  if (!day) return null;
  const [y, m, d] = day.split("-").map(Number);
  if (!y || !m || !d) return null;
  return Math.floor(Date.UTC(y, m - 1, d, 12) / 1000);
}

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

  /*
   * "Last worn" follows the DAY SHE SAYS, not the moment she tapped.
   *
   * It used to be `now`, so logging yesterday's outfit this morning showed
   * "last on today" — the same mismatch as filing it under the wrong day, one
   * field over. `wornOn` is a date with no time in it, so it becomes midday
   * UTC: that renders as the right date anywhere between UTC-11 and UTC+11,
   * where midnight would slip a day for half the world.
   */
  const wornAt = dayToSeconds(options.wornOn) ?? now;

  const links = await db.select().from(t.outfitItems).where(eq(t.outfitItems.outfitId, id));
  await db
    .update(t.outfits)
    .set({ wearCount: sql`${t.outfits.wearCount} + 1`, lastWornAt: wornAt })
    .where(eq(t.outfits.id, id));

  if (links.length) {
    await db
      .update(t.items)
      .set({ wearCount: sql`${t.items.wearCount} + 1`, lastWornAt: wornAt })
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
    layer: isLayer(piece.item),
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
/*
 * ARCHIVED OUTFITS STILL COUNT HERE. Archiving says "I don't want this look in
 * my list any more"; it does not unsay "the boots were too heavy with this
 * skirt". The note is about a day she actually wore those clothes, and it is
 * as true after she archives the look as before — often it is WHY she archived
 * it. Dropping it would make archiving quietly erase feedback.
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

/**
 * Correcting a wearing: the day, the note, the thumb.
 *
 * THIS TABLE IS NOT APPEND-ONLY, AND SAYING IT WAS WAS MY MISTAKE. It was
 * built in `item_analyses`' image — "the log is evidence, and evidence you can
 * edit is evidence about nothing" — and that reasoning does not transfer.
 * `item_analyses` holds what the MODEL said, and its whole value is that a
 * human correction cannot destroy the claim being corrected: two parties, and
 * the disagreement is the asset.
 *
 * A wearing has one author. It is her record of her own week, and when she
 * gets the day wrong the honest version is the corrected one — not the wrong
 * one preserved for a posterity nobody is auditing. "Maybe I've decided I
 * didn't like it. Change the date if I decided, oops, I put it on the wrong
 * day."
 *
 * What survives from that design is the shape that was right for other
 * reasons: one row per wearing rather than one overwritable field on the
 * outfit, so a second note never destroys the first.
 */
export async function updateWear(
  id: string,
  patch: { wornOn?: string; note?: string | null; verdict?: WearVerdict | null },
): Promise<boolean> {
  const db = await getDb();
  const accountId = await currentAccountId();

  const [row] = await db
    .select({ outfitId: t.wears.outfitId })
    .from(t.wears)
    .where(and(eq(t.wears.id, id), eq(t.wears.accountId, accountId)))
    .limit(1);
  if (!row) return false;

  const changes: Partial<typeof t.wears.$inferInsert> = {};
  if (patch.wornOn !== undefined) changes.wornOn = patch.wornOn;
  if (patch.note !== undefined) changes.note = patch.note?.trim() || null;
  if (patch.verdict !== undefined) changes.verdict = patch.verdict;
  if (Object.keys(changes).length) {
    await db.update(t.wears).set(changes).where(eq(t.wears.id, id));
  }

  if (patch.wornOn !== undefined) await refreshLastWorn(row.outfitId, accountId);

  return true;
}

/**
 * Removing a wearing she logged by mistake.
 *
 * `wear_count` comes down with it, floored at zero. The counter is
 * authoritative for HOW MANY and carries history from before this table
 * existed, so it is never recomputed from the rows — that would erase every
 * wearing that predates the log. Decrementing is the only move that is correct
 * in both worlds.
 */
export async function deleteWear(id: string): Promise<boolean> {
  const db = await getDb();
  const accountId = await currentAccountId();

  const [row] = await db
    .select({ outfitId: t.wears.outfitId })
    .from(t.wears)
    .where(and(eq(t.wears.id, id), eq(t.wears.accountId, accountId)))
    .limit(1);
  if (!row) return false;

  await db.delete(t.wears).where(eq(t.wears.id, id));
  await db
    .update(t.outfits)
    .set({ wearCount: sql`max(0, ${t.outfits.wearCount} - 1)` })
    .where(and(eq(t.outfits.id, row.outfitId), eq(t.outfits.accountId, accountId)));

  await refreshLastWorn(row.outfitId, accountId);

  return true;
}

/**
 * Points "last worn" at the newest remaining wearing.
 *
 * Left alone when no rows are left: `wear_count` may still carry wearings from
 * before this table existed, and blanking the date would claim she has never
 * worn something she has.
 */
async function refreshLastWorn(outfitId: string, accountId: string): Promise<void> {
  const db = await getDb();
  const [newest] = await db
    .select({ wornOn: t.wears.wornOn })
    .from(t.wears)
    .where(and(eq(t.wears.outfitId, outfitId), eq(t.wears.accountId, accountId)))
    .orderBy(desc(t.wears.wornOn))
    .limit(1);
  if (!newest) return;

  const seconds = dayToSeconds(newest.wornOn);
  if (seconds === null) return;
  await db
    .update(t.outfits)
    .set({ lastWornAt: seconds })
    .where(and(eq(t.outfits.id, outfitId), eq(t.outfits.accountId, accountId)));
}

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
