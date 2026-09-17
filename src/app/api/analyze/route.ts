import { z } from "zod";
import { handleError, ok } from "@/lib/api";
import { NotFoundError } from "@/lib/errors";
import { analyzeGarment } from "@/lib/ai/tagging";
import { recordAnalysis } from "@/lib/items/analyses";
import { applyUprightRotation, hasVariant } from "@/lib/storage/images";
import { forgetDeclined } from "@/lib/vision/queue";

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

    const { analysis, model, variant } = await analyzeGarment(imageIds, { hint });

    /*
     * Keep what the model said, here, before the edit screen exists.
     *
     * This is the only moment the model's own answer is on its own. From the
     * next screen onwards it is whatever survived being corrected, and the
     * correction is the valuable half: a human answer to a question the model
     * has already answered, about a real garment. `items` holds one row per
     * garment, so without this the disagreement is overwritten the instant it
     * happens.
     *
     * Deliberately not awaited into the response's critical path any further
     * than this, and deliberately unable to fail it — recordAnalysis swallows
     * its own errors. A label that took twenty seconds must not be lost to a
     * bookkeeping write.
     */
    await recordAnalysis({ model, variant, imageIds, hint }, analysis);

    /*
     * Stand the garment up. Every photo is re-derived from its retained
     * original, so this is lossless and repeatable — and it is the only fix for
     * a garment lying at an angle, which no EXIF tag describes.
     */
    const degrees = Number(analysis.uprightRotation);
    if (degrees) {
      for (const imageId of imageIds) {
        const rotated = await applyUprightRotation(imageId, degrees);
        // The previous cut, if any, was of the old orientation.
        if (rotated) forgetDeclined(imageId);
      }
    }

    return ok(analysis);
  } catch (err) {
    return handleError(err);
  }
}
