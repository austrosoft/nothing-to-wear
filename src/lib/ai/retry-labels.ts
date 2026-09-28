import { and, asc, eq, inArray, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { analysisRunning, ensureAnalysis } from "./analysis-queue";
import { withinBudget } from "./budget";
import { isAIConfigured } from "./client";
import { applyPlaceholderName, PLACEHOLDER_NAME } from "@/lib/items/repo";
import type { AccountId } from "@/lib/accounts";

/**
 * Unread garments get read again, on traffic she is already generating.
 *
 * The Anthropic credits ran out mid-session on 28 Sept. Twenty-one garments
 * were photographed in the fourteen minutes before the top-up and none was
 * read — and they were still unread two hours later, because the only cure was
 * a script somebody had to think of running. "A retry that needs someone to ask
 * for it is not a retry": a transient outage became permanent damage.
 *
 * So it is opportunistic, which is the pattern `auth.ts` already uses for
 * expired sessions and states the reason for — A SWEEP THAT NEEDS A CRON IS A
 * SWEEP THAT STOPS RUNNING. She is photographing a wardrobe, so the traffic
 * that heals the closet is the traffic she is already making: every capture
 * picks up a couple of stragglers behind the new garment's own read.
 *
 * Deliberately NOT a job queue, a worker or a cron. Two columns, one query, a
 * cap and a backoff.
 */

/** The two that mean a person stood behind the labels. */
const ENDORSEMENTS = ["confirmed", "edited"];

/** Per sweep. Small on purpose: this rides on a request that owes her a fast answer. */
const PER_SWEEP = 2;

/**
 * After this many tries, stop.
 *
 * Without it this is an infinite loop that bills for a photo the model will
 * never read — a 0-byte upload, a corrupt JPEG — retried on every capture for
 * ever. Five tries across the backoff below spans about half a day, which
 * covers a top-up that takes minutes and one that takes until the evening.
 */
export const MAX_ATTEMPTS = 5;

/** 1m, 5m, 25m, 2h, 10h. */
function backoffSeconds(attempts: number): number {
  return 60 * Math.pow(5, Math.min(attempts, MAX_ATTEMPTS - 1));
}

/**
 * Garments worth asking about again.
 *
 * THE ENDORSEMENT TEST IS THE LINE THAT MUST NOT BE WRONG, and `reviewed_via
 * IS NULL` is not it. Re-reading replaces the labels, so `confirmed` and
 * `edited` — her answers — are never touched. But `opened` and `dismissed` are
 * NOT endorsements: she looked at an unnamed garment, or cleared the queue.
 * Gating on null alone would let a single glance leave a garment permanently
 * unlabellable, which is the very thing this is meant to prevent. Gating on
 * `reviewed_at` would do the same, harder. `applyLabel` refusing to write
 * unless the row is still `pending` is the second belt.
 */
export async function eligibleForRetry(accountId: AccountId, limit: number) {
  const db = await getDb();
  const now = Math.floor(Date.now() / 1000);
  /*
   * The backoff is applied in JS, not in SQL, DELIBERATELY. Expressing it as
   * `power(5, min(attempts, 4))` needs SQLite's math functions, which are a
   * compile-time option — and if they are absent the query throws, this
   * module's own catch swallows it, and the sweep silently does nothing. That
   * is precisely the invisible failure this whole change exists to remove.
   *
   * So SQL applies the SHORTEST backoff, which every candidate must clear
   * anyway, and the exact per-attempt threshold is checked below. The
   * over-selection is bounded by `limit * 4` rows.
   */
  const rows = await db
    .select({
      id: t.items.id,
      attempts: t.items.labelAttempts,
      triedAt: t.items.labelTriedAt,
    })
    .from(t.items)
    .where(
      and(
        eq(t.items.accountId, accountId),
        inArray(t.items.labelState, ["pending", "failed"]),
        or(isNull(t.items.reviewedVia), notInArray(t.items.reviewedVia, ENDORSEMENTS)),
        lt(t.items.labelAttempts, MAX_ATTEMPTS),
        or(isNull(t.items.labelTriedAt), lt(t.items.labelTriedAt, now - backoffSeconds(0))),
      ),
    )
    .orderBy(asc(t.items.createdAt))
    .limit(limit * 4);

  return rows
    .filter((r) => r.triedAt === null || r.triedAt < now - backoffSeconds(r.attempts))
    .slice(0, limit);
}

/**
 * Garments she saved while they were still called "New piece".
 *
 * These are the ones `eligibleForRetry` rightly refuses: `edited` or
 * `confirmed`, so her labels stand. But the NAME is not hers. On 28 Sept she
 * saved all 21 outage garments unnamed because the API was down — the save
 * endorsed her category and colours, not a placeholder title nobody picks. So
 * they get a read whose answer is used for the name alone
 * (`applyPlaceholderName`), under the same cap and backoff.
 */
export async function eligibleForNaming(accountId: AccountId, limit: number) {
  const db = await getDb();
  const now = Math.floor(Date.now() / 1000);
  const rows = await db
    .select({
      id: t.items.id,
      attempts: t.items.labelAttempts,
      triedAt: t.items.labelTriedAt,
    })
    .from(t.items)
    .where(
      and(
        eq(t.items.accountId, accountId),
        eq(t.items.name, PLACEHOLDER_NAME),
        inArray(t.items.reviewedVia, ENDORSEMENTS),
        // A pending one is being read already, and will be named by that read.
        ne(t.items.labelState, "pending"),
        lt(t.items.labelAttempts, MAX_ATTEMPTS),
        or(isNull(t.items.labelTriedAt), lt(t.items.labelTriedAt, now - backoffSeconds(0))),
      ),
    )
    .orderBy(asc(t.items.createdAt))
    .limit(limit * 4);

  return rows
    .filter((r) => r.triedAt === null || r.triedAt < now - backoffSeconds(r.attempts))
    .slice(0, limit);
}

/** Records that we are about to spend a call on this garment. */
export async function markLabelAttempt(itemId: string, accountId: string): Promise<void> {
  const db = await getDb();
  await db
    .update(t.items)
    .set({
      labelAttempts: sql`${t.items.labelAttempts} + 1`,
      labelTriedAt: Math.floor(Date.now() / 1000),
    })
    .where(and(eq(t.items.id, itemId), eq(t.items.accountId, accountId)));
}

async function photosOf(itemId: string): Promise<string[]> {
  const db = await getDb();
  const photos = await db
    .select({ imageId: t.itemImages.imageId })
    .from(t.itemImages)
    .where(eq(t.itemImages.itemId, itemId))
    .limit(3);
  return photos.map((p) => p.imageId);
}

/**
 * Picks up a few unread garments and re-reads them. Never throws, never waits.
 *
 * The caller is serving a request that owes somebody an answer, so this is
 * fired and forgotten exactly like the capture path's own job.
 */
export async function sweepStaleLabels(accountId: AccountId): Promise<number> {
  if (!isAIConfigured()) return 0;
  try {
    const rows = await eligibleForRetry(accountId, PER_SWEEP);
    let started = 0;
    for (const row of rows) {
      // The budget is a ceiling on what she can spend, and a background retry
      // is the last thing that should eat into it.
      if (!withinBudget(accountId, "label")) break;

      const imageIds = await photosOf(row.id);
      if (!imageIds.length) continue;
      // Already in flight — joining would be harmless but bumping the counter
      // for somebody else's call would not.
      if (analysisRunning(imageIds)) continue;

      /*
       * Back to `pending` BEFORE the call, or `applyLabel` refuses to write and
       * the money is spent for nothing — the same trap the re-read button has.
       * `reviewed_via` is already null here, so nothing of hers is reset.
       */
      const db = await getDb();
      await db
        .update(t.items)
        .set({ labelState: "pending" })
        .where(and(eq(t.items.id, row.id), eq(t.items.accountId, accountId)));
      await markLabelAttempt(row.id, accountId);

      console.log(`[label] retry account=${accountId} item=${row.id} attempt=${row.attempts + 1}`);
      void ensureAnalysis(imageIds, { accountId });
      started += 1;
    }

    /*
     * Then the ones she saved unnamed, in whatever room is left. Nothing goes
     * back to `pending` — her labels stand — and only the name is taken from
     * the answer.
     */
    const naming = started < PER_SWEEP ? await eligibleForNaming(accountId, PER_SWEEP - started) : [];
    for (const row of naming) {
      if (!withinBudget(accountId, "label")) break;
      const imageIds = await photosOf(row.id);
      if (!imageIds.length) continue;
      if (analysisRunning(imageIds)) continue;

      await markLabelAttempt(row.id, accountId);
      console.log(`[label] name-retry account=${accountId} item=${row.id} attempt=${row.attempts + 1}`);
      void ensureAnalysis(imageIds, { accountId })
        .then((result) => applyPlaceholderName(row.id, accountId, result.analysis.name))
        // The failure is already logged by the job itself; the attempt is counted.
        .catch(() => {});
      started += 1;
    }
    return started;
  } catch (err) {
    // Bookkeeping must never break the request it is riding on.
    console.warn("[label] sweep failed:", err instanceof Error ? err.message : err);
    return 0;
  }
}
