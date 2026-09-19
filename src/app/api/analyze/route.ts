import { z } from "zod";
import { handleError, ok } from "@/lib/api";
import { NotFoundError } from "@/lib/errors";
import { ensureAnalysis, analysisRunning } from "@/lib/ai/analysis-queue";
import { recordedAnalysisFor } from "@/lib/items/analyses";
import { currentAccountId } from "@/lib/accounts";
import { spendModelCall } from "@/lib/ai/budget";
import { hasVariant } from "@/lib/storage/images";

export const runtime = "nodejs";
export const maxDuration = 120;

const BodySchema = z.object({
  imageIds: z.array(z.string()).min(1).max(3),
  hint: z.string().max(500).optional(),
});

/** The AI-labelling stage, on demand: photos in, proposed garment record out. */
export async function POST(request: Request) {
  try {
    const { imageIds, hint } = BodySchema.parse(await request.json());

    /*
     * An id with no rendition behind it is a missing thing, not a broken
     * server: deeper down it becomes "image X (full) not found on disk" from
     * inside the vision call, which is a 500 and reads like a crash. Checked
     * here, before anything is spent on it.
     */
    const missing: string[] = [];
    for (const imageId of imageIds) {
      if (!(await hasVariant(imageId, "full"))) missing.push(imageId);
    }
    if (missing.length) {
      throw new NotFoundError(
        missing.length > 1
          ? "Those photos are no longer stored — re-take them."
          : "That photo is no longer stored — re-take it.",
        `unknown image id(s): ${missing.join(", ")}`,
      );
    }

    /*
     * Handed to a job that is NOT tied to this request.
     *
     * Labelling runs 7-20 seconds and she is holding a phone in front of a
     * wardrobe, so the tab gets backgrounded and iOS kills the request. What
     * used to happen then was a second full run on return: another wait,
     * another paid call, for an answer the first run had probably already
     * produced. Now abandoning this await abandons only the await — the job
     * finishes and records its answer, and the phone collects it with GET.
     */
    const accountId = await currentAccountId();
    // After the missing-photo check, so a request that was never going to
    // reach the model does not spend a slot, and before the call itself.
    spendModelCall(accountId, "label");

    const analysis = (await ensureAnalysis(imageIds, { hint, accountId }))
      .analysis;

    return ok(analysis);
  } catch (err) {
    return handleError(err);
  }
}

/**
 * Did the labelling finish while the phone was asleep?
 *
 * The companion to the job queue. A backgrounded tab loses its request but not
 * the work, so on return the phone asks here before it considers paying for a
 * second run. Three answers: the finished analysis, "still running", or
 * "nothing" — which means start one.
 */
export async function GET(request: Request) {
  try {
    const raw = new URL(request.url).searchParams.get("imageIds") ?? "";
    const imageIds = QuerySchema.parse(raw.split(",").filter(Boolean));

    const analysis = await recordedAnalysisFor(imageIds);
    if (analysis) return ok({ status: "done" as const, analysis });
    return ok({
      status: analysisRunning(imageIds)
        ? ("running" as const)
        : ("none" as const),
    });
  } catch (err) {
    return handleError(err);
  }
}

const QuerySchema = z.array(z.string().min(1)).min(1).max(3);
