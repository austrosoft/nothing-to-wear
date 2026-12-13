import { z } from "zod";
import { handleError, ok } from "@/lib/api";
import { NotFoundError } from "@/lib/errors";
import { ensureAnalysis } from "@/lib/ai/analysis-queue";
import { currentAccountId } from "@/lib/accounts";
import { withinBudgetToday } from "@/lib/ai/budget";
import { markLabelAttempt, sweepStaleLabels } from "@/lib/ai/retry-labels";
import { createItem } from "@/lib/items/repo";
import { hasVariant } from "@/lib/storage/images";
import { isAIConfigured } from "@/lib/ai/client";

export const runtime = "nodejs";

const BodySchema = z.object({
  imageIds: z.array(z.string()).min(1).max(3),
  hint: z.string().max(500).optional(),
});

/**
 * One photo in, one garment out, immediately.
 *
 * This is the whole point of the capture loop: cataloguing a wardrobe is dozens
 * of pieces, and labelling takes 7-20 seconds each. Waiting for the model
 * before the garment exists meant standing in front of the wardrobe watching a
 * spinner, once per piece. So the garment is created NOW, marked as still being
 * read, and the label lands on it whenever it arrives.
 *
 * Nothing here waits for the model. `ensureAnalysis` hands the work to a job
 * that outlives this request — see src/lib/ai/analysis-queue.ts — and the job
 * writes the label onto the garment when it finishes, whether or not anyone is
 * still holding the phone.
 */
export async function POST(request: Request) {
  try {
    const { imageIds, hint } = BodySchema.parse(await request.json());

    // Same check as /api/analyze, and for the same reason: an id with no
    // rendition behind it is a missing thing, not a broken server.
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
     * `pending` only when something is actually going to read it. With no API
     * key there is no model to wait for, so the garment lands ready to be
     * typed in by hand rather than claiming a label is on its way.
     *
     * THE BUDGET IS A REASON NOT TO READ IT, NEVER A REASON TO REFUSE THE
     * PHOTO. This route's one promise is that the garment exists the instant
     * the shutter closes — that is why the label was made asynchronous at all
     * — so a spent budget must not turn a photographed piece into an error
     * message. It takes the same path as no API key: the garment lands, it
     * lands needing a name, and she can type one. Refusing outright would
     * lose the picture she just took to protect a credit balance, which is
     * the wrong thing to protect.
     */
    const accountId = await currentAccountId();
    const willLabel = isAIConfigured() && (await withinBudgetToday(accountId, "label"));

    const item = await createItem(
      {
        /*
         * A neutral placeholder, NOT "Reading…". The card already says
         * "Reading the photo…" for itself while the state is pending, and when
         * there is no model — or it fails — a garment sitting in her closet
         * called "Reading…" for ever is a lie the UI cannot walk back.
         */
        name: "New piece",
        labelState: willLabel ? "pending" : "failed",
        /*
         * ZERO UNTIL A MODEL HAS ACTUALLY WRITTEN SOMETHING. This was
         * `willLabel ? 1 : 0` — claiming the label was AI-generated at the
         * moment the shutter closed, before any model had seen the photo —
         * and it broke the invariant `markLabelFailed` depends on.
         *
         * That function reads `case when ai_generated = 1 then 'done' else
         * 'failed' end`, on the documented premise that a 1 means "a model has
         * successfully named this piece at some point" (it is set by
         * `applyLabel`). With the flag set optimistically here, a garment whose
         * FIRST read failed was marked `done` rather than `failed`: still
         * called "New piece", never read by anything, and sitting in the review
         * deck as though a model had labelled it.
         *
         * `applyLabel` sets it to 1 on success, which is the only place that
         * should.
         */
        aiGenerated: 0,
      },
      imageIds,
    );

    if (willLabel) {
      /*
       * Deliberately NOT awaited. The response goes back as soon as the
       * garment exists, so she can photograph the next piece; the job runs on
       * regardless. ensureAnalysis holds its own reference and swallows a
       * rejection that nobody is listening for, so dropping this promise is
       * safe by construction rather than by luck.
       */
      void markLabelAttempt(item.id, accountId);
      void ensureAnalysis(imageIds, { hint, accountId });
    }

    /*
     * AND A COUPLE OF STRAGGLERS BEHIND IT.
     *
     * When the credits ran out on 28 Sept, twenty-one garments went unread and
     * were STILL unread two hours after the top-up, because the only cure was a
     * script somebody had to think of running. A retry that needs someone to
     * ask for it is not a retry — it turns a transient outage into permanent
     * damage.
     *
     * She is photographing a wardrobe, so the traffic that heals the closet is
     * the traffic she is already making. Fired and forgotten, like the garment's
     * own read: this route's promise is that the piece exists the instant the
     * shutter closes, and bookkeeping does not get to slow that down.
     */
    void sweepStaleLabels(accountId);

    return ok({ item, labelling: willLabel }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}
