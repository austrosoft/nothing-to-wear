import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import { getDb } from "@/lib/db";
import { currentAccountId } from "@/lib/accounts";
import * as t from "@/lib/db/schema";
import type { GarmentAnalysis } from "@/lib/ai/schemas";
import type { AccountId } from "@/lib/accounts";

/**
 * The record of what the model said, before anyone corrected it.
 *
 * Every function here either inserts a new answer or attaches an existing one
 * to the garment it became. Nothing in this module — or anywhere else — edits
 * an answer once it is written. That is the entire point: the value of this
 * table is that it disagrees with `items`.
 */

export interface AnalysisContext {
  /** The model that produced the answer. */
  model: string;
  /** The rendition it was shown — `cutout`, `full`, etc. */
  variant: string;
  imageIds: string[];
  hint?: string;
  /**
   * The closet this belongs to, captured by the caller.
   *
   * Required, because the caller that matters — the analysis job — outlives
   * its request, and `currentAccountId()` reads a cookie that only exists
   * inside one. Falling back to the default there would file her garment in
   * the wrong closet silently, which is worse than not recording it.
   */
  accountId: AccountId;
}

/**
 * Stores one model answer. Called on the analyse path, before the user has seen
 * the edit screen, so what lands here is the model's answer rather than the one
 * that survived being corrected.
 *
 * Never throws into the caller. A labelling pass that succeeded must not be
 * turned into a failed request because the bookkeeping behind it failed — the
 * person is standing in front of a wardrobe holding a phone, and losing their
 * label to save a training row is exactly the wrong trade.
 */
export async function recordAnalysis(
  context: AnalysisContext,
  analysis: GarmentAnalysis,
): Promise<string | null> {
  try {
    const db = await getDb();
    const id = nanoid(12);
    await db.insert(t.itemAnalyses).values({
      id,
      itemId: null,
      accountId: context.accountId,
      model: context.model,
      variant: context.variant,
      imageIds: JSON.stringify(context.imageIds),
      hint: context.hint ?? null,
      analysis: JSON.stringify(analysis),
      createdAt: Math.floor(Date.now() / 1000),
    });
    return id;
  } catch {
    return null;
  }
}

/**
 * Attaches the answers about these photos to the garment they became.
 *
 * Matched on the photos rather than threaded through the client, because the
 * client that saves a garment is whatever JavaScript the phone happens to have
 * cached — and a linking scheme that a stale bundle silently skips would lose
 * exactly the rows nobody notices missing. The photos are already the join.
 *
 * Only ever fills `item_id` in from null, and only within one closet, so a
 * re-analysis of the same garment links too and nothing can be re-pointed at a
 * second item later. Unlinked rows are not lost either way — they carry their
 * image ids.
 */
export async function linkAnalysesToItem(itemId: string, imageIds: string[]): Promise<number> {
  if (!imageIds.length) return 0;
  try {
    const db = await getDb();
    const accountId = await currentAccountId();

    const candidates = await db
      .select({ id: t.itemAnalyses.id, imageIds: t.itemAnalyses.imageIds })
      .from(t.itemAnalyses)
      .where(and(eq(t.itemAnalyses.accountId, accountId), isNull(t.itemAnalyses.itemId)));

    const saved = new Set(imageIds);
    const mine = candidates
      .filter((row) => {
        const ids = safeIds(row.imageIds);
        // Every photo the model was shown ended up on this garment. A subset,
        // not equality: the front photo is analysed alone first, and the
        // garment is saved with the angles added afterwards.
        return ids.length > 0 && ids.every((id) => saved.has(id));
      })
      .map((row) => row.id);

    if (!mine.length) return 0;
    await db
      .update(t.itemAnalyses)
      .set({ itemId })
      .where(and(inArray(t.itemAnalyses.id, mine), isNull(t.itemAnalyses.itemId)));
    return mine.length;
  } catch {
    // Same reasoning as recordAnalysis: never fail a save over bookkeeping.
    return 0;
  }
}

function safeIds(value: string): string[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/** One garment's model answers, oldest first. */
export async function analysesForItem(itemId: string): Promise<t.ItemAnalysisRow[]> {
  const db = await getDb();
  return db
    .select()
    .from(t.itemAnalyses)
    .where(eq(t.itemAnalyses.itemId, itemId))
    .orderBy(t.itemAnalyses.createdAt);
}


/**
 * The answer already on record for exactly these photos, if there is one.
 *
 * This is what makes an abandoned labelling run worth having: the phone comes
 * back, asks whether the work finished, and gets the answer instead of paying
 * for a second one.
 *
 * Matched on the set of photos rather than on a stored key, so the order the
 * angles arrive in does not matter, and only against rows not yet attached to
 * a garment — once it is saved, this draft is over.
 */
export async function recordedAnalysisFor(imageIds: string[]): Promise<GarmentAnalysis | null> {
  if (!imageIds.length) return null;
  const db = await getDb();
  const accountId = await currentAccountId();

  const rows = await db
    .select()
    .from(t.itemAnalyses)
    .where(and(eq(t.itemAnalyses.accountId, accountId), isNull(t.itemAnalyses.itemId)))
    .orderBy(desc(t.itemAnalyses.createdAt))
    .limit(50);

  const wanted = [...imageIds].sort().join(",");
  for (const row of rows) {
    if (safeIds(row.imageIds).sort().join(",") !== wanted) continue;
    try {
      return JSON.parse(row.analysis) as GarmentAnalysis;
    } catch {
      return null;
    }
  }
  return null;
}
