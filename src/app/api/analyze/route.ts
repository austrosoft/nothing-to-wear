import { z } from "zod";
import { handleError, ok } from "@/lib/api";
import { analyzeGarment } from "@/lib/ai/tagging";
import { applyUprightRotation } from "@/lib/storage/images";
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
