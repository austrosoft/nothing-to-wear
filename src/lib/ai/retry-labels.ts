import { and, asc, desc, eq, gt, inArray, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { analysisRunning, ensureAnalysis } from "./analysis-queue";
import { withinBudgetToday } from "./budget";
import { isAIConfigured } from "./client";
import { applyToUnedited, PLACEHOLDER_NAME } from "@/lib/items/repo";
import type { AccountId } from "@/lib/accounts";
import type { GarmentAnalysis } from "./schemas";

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
 * `eligibleForRetry` rightly refuses these — `edited` or `confirmed` — because
 * a full re-read would replace what she changed. But "New piece" means nothing
 * ever read it: on 28 Sept she saved all 21 outage garments while the API was
 * down. So they get a read whose answer fills only the fields she left at
 * their capture defaults (`applyToUnedited`), under the same cap and backoff.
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

/**
 * Garments she saved with a name of her OWN and nothing else: fresh read,
 * fill only the blanks.
 *
 * The drain filled the ten the model had named, from the stored answer. Six
 * more still had blank colours, seasons, material and prose: four outage
 * garments she named herself, and two whose read a deploy restart killed
 * mid-flight before she named them. Her name has no stored answer to match,
 * so it takes a new read. applyToUnedited keeps her name and category and
 * writes only fields still at their capture defaults. The marker is the
 * missing style prose, which she does not type and every answer writes.
 */
export async function eligibleForFill(accountId: AccountId, limit: number) {
  const db = await getDb();
  const now = Math.floor(Date.now() / 1000);
  const rows = await db
    .select({ id: t.items.id, attempts: t.items.labelAttempts, triedAt: t.items.labelTriedAt })
    .from(t.items)
    .where(
      and(
        eq(t.items.accountId, accountId),
        ne(t.items.name, PLACEHOLDER_NAME),
        isNull(t.items.styleDescription),
        inArray(t.items.reviewedVia, ENDORSEMENTS),
        eq(t.items.labelState, "done"),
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
 * Outage garments that got a NAME and nothing else, filled from the answer
 * already on record. No model call.
 *
 * bf9072f's name-only pass named ten of the 28 Sept garments before the
 * field-level fill existed. After that the name was no longer "New piece", so
 * `eligibleForNaming` skipped them and they kept blank colours, seasons,
 * material and prose for good. That is half the fix the owner's rule asks
 * for: "things she didn't edit, we should fix."
 *
 * Narrow on purpose. It takes only a garment she saved (edited/confirmed)
 * with no style prose (capture leaves it null, every model answer writes
 * it), named exactly what the model called it, whose recorded answer came
 * AFTER her last save, so nothing she saved could have been a reply to a
 * model answer. applyToUnedited then fills only fields still at their
 * capture defaults. Once filled, the prose is set and the row stops matching.
 */
export async function backfillNamedOnly(
  accountId: AccountId,
  limit = 5,
): Promise<{ id: string; filled: boolean }[]> {
  const db = await getDb();
  const rows = await db
    .select({ id: t.items.id, name: t.items.name, reviewedAt: t.items.reviewedAt })
    .from(t.items)
    .where(
      and(
        eq(t.items.accountId, accountId),
        /*
         * The marker is the style prose, NOT category 'other'. Capture leaves
         * it null, every model answer writes it, and it is not something she
         * types. Keying on 'other' missed the real ten: she had set their
         * category herself ("Tops") and left everything else blank, so the
         * drain ran at 11:03Z and filled none of them.
         */
        isNull(t.items.styleDescription),
        // NOT gated on ai_generated: bf9072f's name write never set it and her
        // saves write 0, so every one of the ten real rows carries a 0. The
        // proof a model wrote the name is the name matching the stored answer.
        ne(t.items.name, PLACEHOLDER_NAME),
        inArray(t.items.reviewedVia, ENDORSEMENTS),
        ne(t.items.labelState, "pending"),
      ),
    )
    .orderBy(asc(t.items.createdAt))
    .limit(limit);

  const results: { id: string; filled: boolean }[] = [];
  for (const row of rows) {
    const photos = await photosOf(row.id);
    if (!photos.length) continue;
    const [answer] = await db
      .select({ analysis: t.itemAnalyses.analysis, createdAt: t.itemAnalyses.createdAt })
      .from(t.itemAnalyses)
      .where(
        and(
          eq(t.itemAnalyses.accountId, accountId),
          gt(t.itemAnalyses.createdAt, row.reviewedAt ?? 0),
          or(...photos.map((id) => sql`${t.itemAnalyses.imageIds} like ${`%"${id}"%`}`)),
        ),
      )
      .orderBy(desc(t.itemAnalyses.createdAt))
      .limit(1);
    if (!answer) continue;

    let analysis: GarmentAnalysis;
    try {
      analysis = JSON.parse(answer.analysis) as GarmentAnalysis;
    } catch {
      continue;
    }
    // Only a name the model wrote, and an answer with the prose that marks a
    // row as filled — otherwise it would match again on every sweep.
    if (!analysis.styleDescription?.trim() || analysis.name?.trim() !== row.name) continue;

    const done = await applyToUnedited(row.id, accountId, analysis);
    console.log(`[label] backfill-fields account=${accountId} item=${row.id} ${done ? "filled" : "refused"}`);
    results.push({ id: row.id, filled: done });
  }
  return results;
}

type Candidate = { id: string; attempts: number };
type DrainResult = "filled" | "named" | "refused" | "failed";

/**
 * One full re-read of an unendorsed garment. Returns the job, or null when it
 * was not started — and says why, because a sweep that goes quiet is the
 * defect this module exists to remove.
 */
async function startRetry(row: Candidate, accountId: AccountId, via: string) {
  const imageIds = await photosOf(row.id);
  if (!imageIds.length) {
    // Counted, so the backoff and the cap move it on instead of re-picking it.
    await markLabelAttempt(row.id, accountId);
    console.log(`[label] skip account=${accountId} item=${row.id} reason=no-photos`);
    return null;
  }
  // Already in flight — joining would be harmless but bumping the counter
  // for somebody else's call would not.
  if (analysisRunning(imageIds)) return null;

  /*
   * Back to `pending` BEFORE the call, or `applyLabel` refuses to write and
   * the money is spent for nothing — the same trap the re-read button has.
   * `reviewed_via` is not an endorsement here, so nothing of hers is reset.
   */
  const db = await getDb();
  await db
    .update(t.items)
    .set({ labelState: "pending" })
    .where(and(eq(t.items.id, row.id), eq(t.items.accountId, accountId)));
  await markLabelAttempt(row.id, accountId);

  console.log(`[label] retry account=${accountId} item=${row.id} attempt=${row.attempts + 1} via=${via}`);
  /*
   * Wrapped, not returned bare: an async function returning a promise hands
   * back that promise's RESULT, so a caller awaiting this would wait for the
   * whole read and could not tell "started" from "nothing to do". The boot
   * drain did exactly that and stopped after one garment.
   */
  const job: Promise<DrainResult> = ensureAnalysis(imageIds, { accountId, feature: "label_retry" }).then(
    () => "filled",
    // The failure is logged by the job itself; the attempt is counted.
    () => "failed",
  );
  return { job };
}

/** One read of a garment she saved unread; fills only fields she left alone. */
async function startNaming(
  row: Candidate,
  accountId: AccountId,
  via: string,
  success: DrainResult = "named",
) {
  const imageIds = await photosOf(row.id);
  if (!imageIds.length) {
    // Counted, so the backoff and the cap move it on instead of re-picking it.
    await markLabelAttempt(row.id, accountId);
    console.log(`[label] skip account=${accountId} item=${row.id} reason=no-photos`);
    return null;
  }
  if (analysisRunning(imageIds)) return null;

  await markLabelAttempt(row.id, accountId);
  console.log(`[label] unread-retry account=${accountId} item=${row.id} attempt=${row.attempts + 1} via=${via}`);
  const job: Promise<DrainResult> = ensureAnalysis(imageIds, { accountId, feature: "label_retry" }).then(
    async (result) => {
      const done = await applyToUnedited(row.id, accountId, result.analysis);
      // Refused means she changed the row mid-read, and hers won. Said aloud.
      if (!done) console.log(`[label] unread-retry account=${accountId} item=${row.id} refused=hers`);
      return done ? success : "refused";
    },
    () => "failed",
  );
  return { job };
}

/**
 * Picks up a few unread garments and re-reads them. Never throws, never waits.
 *
 * The caller is serving a request that owes somebody an answer, so this is
 * fired and forgotten exactly like the capture path's own job.
 */
export async function sweepStaleLabels(accountId: AccountId): Promise<number> {
  try {
    // Costs nothing and needs no key: the answers are already on record.
    await backfillNamedOnly(accountId);
  } catch (err) {
    console.warn("[label] backfill-fields failed:", err instanceof Error ? err.message : err);
  }
  if (!isAIConfigured()) return 0;
  try {
    let started = 0;
    for (const row of await eligibleForRetry(accountId, PER_SWEEP)) {
      // The budget is a ceiling on what she can spend, and a background retry
      // is the last thing that should eat into it.
      if (!(await withinBudgetToday(accountId, "label"))) {
        console.log(`[label] skip account=${accountId} item=${row.id} reason=budget`);
        break;
      }
      if (await startRetry(row, accountId, "sweep")) started += 1;
    }
    /*
     * Then the ones she saved unread, in whatever room is left. Nothing goes
     * back to `pending`; the answer fills only the fields she did not change.
     */
    const naming = started < PER_SWEEP ? await eligibleForNaming(accountId, PER_SWEEP - started) : [];
    for (const row of naming) {
      if (!(await withinBudgetToday(accountId, "label"))) {
        console.log(`[label] skip account=${accountId} item=${row.id} reason=budget`);
        break;
      }
      if (await startNaming(row, accountId, "sweep")) started += 1;
    }
    return started;
  } catch (err) {
    // Bookkeeping must never break the request it is riding on.
    console.warn("[label] sweep failed:", err instanceof Error ? err.message : err);
    return 0;
  }
}

/** Garments in each closet still waiting for a label, by the only honest tests. */
export async function labelCensus(): Promise<
  Map<string, { unread: string[]; placeholder: string[]; unfilled: string[] }>
> {
  const db = await getDb();
  const rows = await db
    .select({
      accountId: t.items.accountId,
      id: t.items.id,
      labelState: t.items.labelState,
      name: t.items.name,
      styleDescription: t.items.styleDescription,
    })
    .from(t.items)
    .where(
      or(
        inArray(t.items.labelState, ["pending", "failed"]),
        eq(t.items.name, PLACEHOLDER_NAME),
        and(isNull(t.items.styleDescription), inArray(t.items.reviewedVia, ENDORSEMENTS)),
      ),
    )
    .orderBy(asc(t.items.createdAt));
  const out = new Map<string, { unread: string[]; placeholder: string[]; unfilled: string[] }>();
  for (const r of rows) {
    const entry = out.get(r.accountId) ?? { unread: [], placeholder: [], unfilled: [] };
    if (r.labelState !== "done") entry.unread.push(r.id);
    if (r.name === PLACEHOLDER_NAME) entry.placeholder.push(r.id);
    /*
     * Named, but no model has written its prose. Without this the census said
     * "every garment is labelled" over ten garments that had a name and
     * nothing else, which is how the boot pass that trusted it skipped them.
     * It over-counts a garment she typed in by hand with no prose, which is
     * the right direction for an audit to be wrong in.
     */
    else if (r.styleDescription === null && r.labelState === "done") entry.unfilled.push(r.id);
    out.set(r.accountId, entry);
  }
  return out;
}

function logCensus(when: string, census: Awaited<ReturnType<typeof labelCensus>>) {
  if (!census.size) {
    console.log(`[label] census ${when}: every garment in every closet is labelled`);
    return;
  }
  for (const [accountId, c] of census) {
    const ids = [...new Set([...c.unread, ...c.placeholder, ...c.unfilled])];
    console.log(
      `[label] census ${when} account=${accountId} unread=${c.unread.length} placeholder=${c.placeholder.length} unfilled=${c.unfilled.length} ids=${ids.join(",")}`,
    );
  }
}

/** Closets with anything that could still need a label. */
async function accountsWithBacklog(): Promise<AccountId[]> {
  const db = await getDb();
  const rows = await db
    .selectDistinct({ accountId: t.items.accountId })
    .from(t.items)
    .where(
      or(
        inArray(t.items.labelState, ["pending", "failed"]),
        eq(t.items.name, PLACEHOLDER_NAME),
        and(isNull(t.items.styleDescription), inArray(t.items.reviewedVia, ENDORSEMENTS)),
      ),
    );
  return rows.map((r) => r.accountId as AccountId);
}

/**
 * How many garments the drain could still act on, and when the soonest one
 * is due. Garments past the cap are not counted: they are finished trying
 * and are `failed` in the deck, for a person.
 */
async function backlog(accountId: AccountId): Promise<{ count: number; nextDue: number | null }> {
  const db = await getDb();
  const rows = await db
    .select({ attempts: t.items.labelAttempts, triedAt: t.items.labelTriedAt })
    .from(t.items)
    .where(
      and(
        eq(t.items.accountId, accountId),
        lt(t.items.labelAttempts, MAX_ATTEMPTS),
        or(
          and(
            inArray(t.items.labelState, ["pending", "failed"]),
            or(isNull(t.items.reviewedVia), notInArray(t.items.reviewedVia, ENDORSEMENTS)),
          ),
          and(
            eq(t.items.name, PLACEHOLDER_NAME),
            inArray(t.items.reviewedVia, ENDORSEMENTS),
            ne(t.items.labelState, "pending"),
          ),
          // Her own name, blanks everywhere else — see eligibleForFill.
          and(
            isNull(t.items.styleDescription),
            inArray(t.items.reviewedVia, ENDORSEMENTS),
            eq(t.items.labelState, "done"),
          ),
        ),
      ),
    );
  let nextDue: number | null = null;
  for (const r of rows) {
    const due = r.triedAt === null ? 0 : r.triedAt + backoffSeconds(r.attempts);
    nextDue = nextDue === null ? due : Math.min(nextDue, due);
  }
  return { count: rows.length, nextDue };
}

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    // Never the thing that keeps a process alive.
    setTimeout(resolve, ms).unref?.();
  });

/** Between two paid reads, so her live capture is never queued behind a repair. */
const DRAIN_PAUSE_MS = 2_000;
/** A spent budget is waited out, not spun on. */
const BUDGET_PAUSE_MS = 5 * 60_000;

/**
 * THE USER IS NEVER PART OF THE REPAIR LOOP.
 *
 * Dominik, when told to have her tap Review to finish the outage repair: "The
 * user is not there to help us fix their issues... asking me to go and do
 * something to help you is not part of the game here." The sweep on capture
 * and /review is a bonus. This is what finishes the job.
 *
 * In-process, started on every boot (src/instrumentation.ts) and by every
 * failed read, and it STOPS when nothing it could act on is left, so it never
 * ticks over an empty table. Not a cron, and not what `auth.ts` warns about:
 * an external scheduler can be forgotten, and this starts with the process.
 *
 * - One at a time with a pause, so twenty garments never arrive at the API
 *   together and a live capture never waits behind a repair.
 * - While a garment waits out its backoff, it sleeps until the soonest is
 *   due. Five attempts is still the end, so a photo that will never read
 *   stops costing money, and a deploy loop cannot multiply anything.
 * - The label budget is honoured: spent means logged and waited out.
 * - One drainer per process, held on globalThis because Next can load this
 *   module into more than one bundle.
 *
 * The census lines at start and end audit every closet, not just the garments
 * someone thought to list.
 */
const drainRef = globalThis as unknown as { __clotherLabelDrain?: Promise<void> | null };

export function startDrain(reason: string): void {
  if (drainRef.__clotherLabelDrain) return;
  drainRef.__clotherLabelDrain = drain(reason).finally(() => {
    drainRef.__clotherLabelDrain = null;
  });
}

/** For tests and callers that must wait for the drain to finish. */
export function drainRunning(): Promise<void> | null {
  return drainRef.__clotherLabelDrain ?? null;
}

async function drain(reason: string): Promise<void> {
  try {
    logCensus(reason, await labelCensus());
    const accounts = await accountsWithBacklog();
    let remaining = 0;
    for (const a of accounts) remaining += (await backlog(a)).count;
    console.log(`[label] drain start reason=${reason} remaining=${remaining}`);

    for (;;) {
      let acted = false;
      let soonest: number | null = null;

      for (const accountId of await accountsWithBacklog()) {
        // Free: the answer is already on record, so no key and no budget.
        for (const r of await backfillNamedOnly(accountId, 100)) {
          console.log(`[label] drain item=${r.id} result=${r.filled ? "filled" : "refused"}`);
        }
        if (!isAIConfigured()) continue;

        const [retry] = await eligibleForRetry(accountId, 1);
        const [naming] = retry ? [] : await eligibleForNaming(accountId, 1);
        const [fill] = retry || naming ? [] : await eligibleForFill(accountId, 1);
        const next = retry ?? naming ?? fill;
        if (next) {
          if (!(await withinBudgetToday(accountId, "label"))) {
            console.log(`[label] drain paused account=${accountId} reason=budget`);
            soonest = Math.min(soonest ?? Infinity, Date.now() / 1000 + BUDGET_PAUSE_MS / 1000);
            continue;
          }
          const started = retry
            ? await startRetry(retry, accountId, "drain")
            : naming
              ? await startNaming(naming, accountId, "drain")
              : await startNaming(fill, accountId, "drain", "filled");
          if (started) {
            console.log(`[label] drain item=${next.id} result=${await started.job}`);
            acted = true;
          }
          await sleep(DRAIN_PAUSE_MS);
        }

        const { nextDue } = await backlog(accountId);
        if (nextDue !== null) soonest = Math.min(soonest ?? Infinity, nextDue);
      }

      if (acted) continue;
      if (soonest === null) break; // nothing left that could ever be acted on
      const waitMs = Math.max(DRAIN_PAUSE_MS, soonest * 1000 - Date.now());
      console.log(`[label] drain waiting seconds=${Math.round(waitMs / 1000)}`);
      await sleep(waitMs);
    }

    let left = 0;
    for (const a of await accountsWithBacklog()) left += (await backlog(a)).count;
    console.log(`[label] drain done remaining=${left}`);
    logCensus("after-drain", await labelCensus());
  } catch (err) {
    console.warn("[label] drain failed:", err instanceof Error ? err.message : err);
  }
}
