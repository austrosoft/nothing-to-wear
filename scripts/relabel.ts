/**
 * Re-read garments no model has ever successfully read.
 *
 * Written after 21 garments were photographed during a 14-minute Anthropic
 * outage on 28 Sept and came out of it unnamed. Every one of them is a paid
 * photo already on disk; the only thing missing is the reading.
 *
 * THE PREDICATE IS THE WHOLE DESIGN, AND THE OBVIOUS ONE IS WRONG.
 * `label_state IN ('pending','failed')` looks right and finds NONE of those 21.
 * They are `done` with `ai_generated = 1`, because `/api/capture` used to set
 * that flag optimistically at creation and `markLabelFailed` reads it as "a
 * model has already named this" — so a first-read failure was filed as a
 * success. That is fixed at the source, but the rows it already produced carry
 * flags that say the opposite of what happened.
 *
 * So this asks the EVIDENCE, not the flags: is there an `item_analyses` row
 * covering this garment's photos? `recordAnalysis` writes one only after a
 * model has answered, so its absence is the one durable fact that a wrong
 * `label_state` or a wrong `ai_generated` cannot fake. Matched on photos with
 * the same subset rule `linkAnalysesToItem` uses, because on the capture path
 * those rows carry a null `item_id` and are joined by their images.
 *
 * Usage:
 *   CLOTHER_ACCOUNT=main npx tsx scripts/relabel.ts            # DRY RUN
 *   CLOTHER_ACCOUNT=main npx tsx scripts/relabel.ts --run      # spends money
 */
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { ensureAnalysis } from "@/lib/ai/analysis-queue";
import { withinBudget } from "@/lib/ai/budget";
import { isAIConfigured } from "@/lib/ai/client";

const RUN = process.argv.includes("--run");

/**
 * Endorsements, and the one thing this must never touch.
 *
 * Re-reading replaces the labels, so a garment she confirmed or corrected would
 * lose her answer to a model's guess. CLAUDE.md is explicit and this is the
 * line to get right: `reviewed_via`, never `reviewed_at` alone — a glance
 * (`opened`) or a bulk `dismissed` is not an endorsement, and those garments
 * are exactly the ones worth re-reading.
 */
const ENDORSED = new Set(["confirmed", "edited"]);

function parseIds(raw: unknown): string[] {
  try {
    const v = JSON.parse(String(raw ?? "[]"));
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

async function main() {
  const accountId = process.env.CLOTHER_ACCOUNT;
  if (!accountId) {
    console.error("Set CLOTHER_ACCOUNT to the closet to work on.");
    process.exit(1);
  }
  const db = await getDb();

  const items = await db.select().from(t.items).where(eq(t.items.accountId, accountId));
  const links = await db
    .select({ itemId: t.itemImages.itemId, imageId: t.itemImages.imageId })
    .from(t.itemImages)
    .where(inArray(t.itemImages.itemId, items.map((i) => i.id)));
  const photosOf = new Map<string, string[]>();
  for (const l of links) photosOf.set(l.itemId, [...(photosOf.get(l.itemId) ?? []), l.imageId]);

  const analyses = await db
    .select({ imageIds: t.itemAnalyses.imageIds })
    .from(t.itemAnalyses)
    .where(eq(t.itemAnalyses.accountId, accountId));
  const analysed = analyses.map((a) => parseIds(a.imageIds)).filter((ids) => ids.length > 0);

  /** Has a model ever answered about this garment's photos? Same subset rule as linkAnalysesToItem. */
  const hasBeenRead = (itemId: string) => {
    const own = new Set(photosOf.get(itemId) ?? []);
    return analysed.some((ids) => ids.every((id) => own.has(id)));
  };

  const candidates = items.filter(
    (i) => !ENDORSED.has(String(i.reviewedVia ?? "")) && !hasBeenRead(i.id),
  );

  console.log(`${items.length} garment(s) in "${accountId}"`);
  console.log(`${candidates.length} never successfully read by any model\n`);
  for (const i of candidates) console.log(`  ${i.id}  ${i.labelState.padEnd(8)} ${i.name}`);

  const endorsedSkips = items.filter((i) => ENDORSED.has(String(i.reviewedVia ?? "")) && !hasBeenRead(i.id));
  if (endorsedSkips.length)
    console.log(`\n${endorsedSkips.length} unread but endorsed by a person — left alone.`);

  if (!candidates.length) return;

  if (!RUN) {
    console.log(`\nDRY RUN. Re-run with --run to read these. ${candidates.length} model call(s).`);
    return;
  }
  if (!isAIConfigured()) {
    console.error("\nNo API key — nothing to read with.");
    process.exit(1);
  }

  let done = 0;
  for (const item of candidates) {
    if (!withinBudget(accountId, "label")) {
      console.log(`\nBudget spent. ${candidates.length - done} left — run again later.`);
      break;
    }
    const imageIds = (photosOf.get(item.id) ?? []).slice(0, 3);
    if (!imageIds.length) {
      console.log(`  skip ${item.id} — no photos`);
      continue;
    }
    /*
     * BACK TO `pending` FIRST, or the whole call is a silent no-op: `applyLabel`
     * writes only while a garment is pending, which is the guard that stops a
     * slow model overwriting a name somebody typed. Forget this and the money
     * is spent and nothing changes.
     */
    await db
      .update(t.items)
      .set({ labelState: "pending", reviewedAt: null, reviewedVia: null })
      .where(and(eq(t.items.id, item.id), eq(t.items.accountId, accountId)));
    try {
      await ensureAnalysis(imageIds, { accountId });
      done += 1;
      console.log(`  read ${item.id}`);
    } catch (err) {
      console.error(`  FAILED ${item.id}:`, err instanceof Error ? err.message : err);
    }
  }
  console.log(`\n${done} garment(s) read.`);
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
