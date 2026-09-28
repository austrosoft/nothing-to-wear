import { analyzeGarment, type AnalysisResult } from "./tagging";
import { applyUprightRotation } from "@/lib/storage/images";
import { forgetDeclined } from "@/lib/vision/queue";
import { recordAnalysis } from "@/lib/items/analyses";
import { applyLabel, markLabelFailed, pendingItemForImages } from "@/lib/items/repo";
import { createJobRunner } from "@/lib/jobs";
import { noteLabelFailure, noteLabelSuccess } from "@/lib/alerts";
import type { AccountId } from "@/lib/accounts";
import type { ModelFeature } from "./usage";

/**
 * Labelling that outlives the phone that asked for it.
 *
 * The person photographs a garment, labelling takes 7-20 seconds, and in that
 * window she looks at something else — a message, the next drawer, the door.
 * iOS suspends the backgrounded tab and kills the request in flight. The old
 * behaviour was to notice on return and run the whole thing again: a second
 * 20-second wait and a second paid call for an answer the first one had very
 * probably already produced.
 *
 * So the work is deliberately NOT tied to the request that starts it. The job
 * lives in this module, the route handler merely waits on it, and if that wait
 * is abandoned the job carries on to completion and records its answer. Coming
 * back then costs a lookup rather than a re-run.
 *
 * "Her edits are her problem, but the AI should process regardless" — which is
 * exactly this line: what she typed is disposable, what the model was paid to
 * produce is not.
 */

/**
 * Joined and detached — see src/lib/jobs.ts. The answer lives in
 * `item_analyses`, not here; this only stops the same garment being labelled
 * twice and keeps the work alive when the phone stops listening.
 */
const runner = createJobRunner<AnalysisResult>();

export function analysisKey(imageIds: string[]): string {
  return [...imageIds].sort().join(",");
}

export interface StartOptions {
  hint?: string;
  /**
   * Captured by the caller, never read in here.
   *
   * `currentAccountId()` reads a cookie, and cookies only exist inside a
   * request. This job is built to outlive its request, so by the time it
   * records anything there may be no request to ask — and the failure would be
   * silent, filing the answer under the wrong closet or not at all.
   */
  accountId: AccountId;
  /** Which feature this read is for, in the cost record. Default: `label`. */
  feature?: ModelFeature;
}

/**
 * Starts labelling these photos, or joins the run already under way.
 *
 * The returned promise can be abandoned safely: the job is held here, not by
 * whoever is waiting on it.
 */
export function ensureAnalysis(imageIds: string[], options: StartOptions): Promise<AnalysisResult> {
  return runner.run(analysisKey(imageIds), () => run(imageIds, options));
}

/** Whether these photos are being labelled right now. */
export function analysisRunning(imageIds: string[]): boolean {
  return runner.running(analysisKey(imageIds));
}

async function run(imageIds: string[], options: StartOptions): Promise<AnalysisResult> {
  let result;
  try {
    result = await analyzeGarment(imageIds, {
      hint: options.hint,
      accountId: options.accountId,
      feature: options.feature,
    });
  } catch (err) {
    /*
     * The garment is already in her closet, marked as still being read. If the
     * model cannot answer, that has to show up there rather than leaving a
     * piece that says "reading…" for ever — a spinner that never resolves is
     * the version of this feature that makes the app look broken.
     */
    const waiting = await pendingItemForImages(imageIds, options.accountId);
    if (waiting) await markLabelFailed(waiting, options.accountId);
    /*
     * AND IT SAYS SO. Fourteen minutes of total labelling failure — every call
     * rejected, twenty-one garments left unnamed — produced NOT ONE LINE in
     * production. The window had to be reconstructed from the ABSENCE of
     * `[items] label`, by noticing a gap between two timestamps.
     *
     * Swallowing the PROMISE is correct and stays: nobody is listening, and an
     * unhandled rejection would take the server down. Swallowing the OUTCOME is
     * not. This is the one place that knows a paid call failed, so it is the
     * place that has to write it down.
     */
    // And the repair starts now, not when somebody next opens the app. The
    // drainer is one per process and waits out the backoff by itself.
    void import("./retry-labels").then((m) => m.startDrain("failure"));
    // And TELLS HIM, rather than leaving it for a screenshot. Billing at once,
    // anything else after three in a row; throttled, and never in the way.
    void noteLabelFailure(err);
    console.error(
      `[label] failed account=${options.accountId} item=${waiting ?? "none"}`,
      err instanceof Error ? err.message : String(err),
    );
    throw err;
  }

  // The first good read after an alert sends the one "working again".
  void noteLabelSuccess();

  /*
   * Recorded here rather than in the route, because the route may already be
   * gone. This is the write that makes an abandoned job worth having.
   */
  await recordAnalysis(
    {
      model: result.model,
      variant: result.variant,
      imageIds,
      hint: options.hint,
      accountId: options.accountId,
    },
    result.analysis,
  );

  /*
   * And onto the garment itself, if one is waiting. This is the half that lets
   * her walk away: the photo became a garment the moment she took it, and the
   * label catches up with it here, whether or not anything is still watching.
   *
   * applyLabel refuses if she has already edited it, so a slow answer never
   * overwrites a person.
   */
  const waiting = await pendingItemForImages(imageIds, options.accountId);
  if (waiting) await applyLabel(waiting, options.accountId, result.analysis);

  /*
   * Standing the garment up belongs to the job for the same reason. It rewrites
   * the stored renditions, so a request that died half way through used to
   * leave the photo lying at an angle with nothing left to fix it.
   */
  const degrees = Number(result.analysis.uprightRotation);
  if (degrees) {
    for (const imageId of imageIds) {
      const rotated = await applyUprightRotation(imageId, degrees);
      if (rotated) forgetDeclined(imageId);
    }
  }

  return result;
}
