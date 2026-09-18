import { z } from "zod";
import { handleError, ok } from "@/lib/api";
import { NotFoundError } from "@/lib/errors";
import { attachPhoto } from "@/lib/items/repo";
import { ensureAnalysis } from "@/lib/ai/analysis-queue";
import { currentAccountId } from "@/lib/accounts";
import { hasVariant } from "@/lib/storage/images";
import { isAIConfigured } from "@/lib/ai/client";

export const runtime = "nodejs";

const BodySchema = z.object({ imageId: z.string().min(1) });

/**
 * Another angle on a garment that is already in the closet.
 *
 * The back, a brand tag, a care label — "brand, size and care are only ever
 * filled from text it can actually see". Before the capture rewrite this was a
 * draft operation; the garment is now saved immediately, so it is an item
 * operation, and it re-reads ALL the photos together rather than the new one
 * alone.
 *
 * Nothing waits for the model here either. The photo is attached, the reading
 * is queued, and she can take the next one.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { imageId } = BodySchema.parse(await request.json());

    if (!(await hasVariant(imageId, "full"))) {
      throw new NotFoundError("That photo is no longer stored — re-take it.");
    }

    const attached = await attachPhoto(id, imageId);
    if (!attached) throw new NotFoundError("That garment is not in this closet.");

    const labelling = attached.relabel && isAIConfigured();
    if (labelling) {
      const accountId = await currentAccountId();
      // Not awaited: same reasoning as /api/capture.
      void ensureAnalysis(attached.imageIds.slice(0, 3), { accountId });
    }

    return ok({ id, photos: attached.imageIds.length, labelling });
  } catch (err) {
    return handleError(err);
  }
}
