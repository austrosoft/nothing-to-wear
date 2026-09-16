import { z } from "zod";
import { handleError, ok } from "@/lib/api";
import { NotFoundError } from "@/lib/errors";
import { analyzeGarment } from "@/lib/ai/tagging";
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

    const analysis = await analyzeGarment(imageIds, { hint });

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
