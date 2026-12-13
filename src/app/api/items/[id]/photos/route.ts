import { z } from "zod";
import { fail, handleError, ok } from "@/lib/api";
import { NotFoundError } from "@/lib/errors";
import { attachPhoto, detachPhoto, MAX_PHOTOS_PER_ITEM } from "@/lib/items/repo";
import { ensureAnalysis } from "@/lib/ai/analysis-queue";
import { withinBudgetToday } from "@/lib/ai/budget";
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
    if (attached === null) throw new NotFoundError("That garment is not in this closet.");
    if (attached === "full") {
      return fail(
        `A piece holds ${MAX_PHOTOS_PER_ITEM} photos. Remove one to add another.`,
        409,
      );
    }

    const accountId = await currentAccountId();
    // Within the label budget like every other read (sec-01). Over it, the
    // photo is still attached and the boot drain reads it once there is room —
    // the /api/capture rule: a spent budget never costs her the picture.
    const labelling =
      attached.relabel && isAIConfigured() && (await withinBudgetToday(accountId, "label"));
    if (labelling) {
      // Not awaited: same reasoning as /api/capture.
      void ensureAnalysis(attached.imageIds.slice(0, 3), { accountId });
    }

    return ok({ id, photos: attached.imageIds.length, labelling });
  } catch (err) {
    return handleError(err);
  }
}

/**
 * Taking a photo back off.
 *
 * "You can remove pictures, add new pictures" — and until now the only way to
 * unpick a photo attached to the wrong garment was to delete the garment. The
 * add screen could put an angle on the wrong piece (see the `??` selection
 * bug), so the ability to undo that is the other half of that fix.
 *
 * Removing does NOT re-read. The labels were written from a set of photos that
 * included this one, so they may now be wrong — but re-reading is a paid call
 * and a decision, which is what the re-read control is for. Silently spending
 * money and overwriting her words because she tidied up a picture is the
 * behaviour this app spends a lot of effort not having.
 */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { imageId } = BodySchema.parse(await request.json());

    const result = await detachPhoto(id, imageId);
    if (result === null) throw new NotFoundError("That photo is not on this garment.");
    if (result === "last") {
      // Not silently reinterpreted as "delete the garment". That control is in
      // the header and says what it does.
      return fail("A garment keeps at least one photo. Delete the piece instead.", 409);
    }

    return ok({ id, photos: result.imageIds.length });
  } catch (err) {
    return handleError(err);
  }
}
