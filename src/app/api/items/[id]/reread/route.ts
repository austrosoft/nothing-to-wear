import { handleError, ok } from "@/lib/api";
import { NotFoundError } from "@/lib/errors";
import { markForReread } from "@/lib/items/repo";
import { ensureAnalysis } from "@/lib/ai/analysis-queue";
import { currentAccountId } from "@/lib/accounts";
import { AINotConfiguredError, isAIConfigured } from "@/lib/ai/client";

export const runtime = "nodejs";

/**
 * Read the photos again, on purpose.
 *
 * "When I go open an existing thing. I should be able to retake pictures,
 * which causes the AI to retrigger."
 *
 * A SEPARATE, DELIBERATE ACTION rather than something attaching or removing a
 * photo does for you. Each re-read is a fresh vision call, and it replaces
 * labels a person may have typed — neither is a thing to do on her behalf
 * because she tidied a picture. `attachPhoto` still re-reads on its own, but
 * only for a garment nobody has reviewed, where there is nothing of hers at
 * stake.
 *
 * It fails when there is no key rather than pretending: a queued analysis that
 * can never run leaves the garment stuck on "being read", which is the exact
 * spinner-that-never-resolves the capture loop exists to avoid.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    if (!isAIConfigured()) throw new AINotConfiguredError();

    const { id } = await params;
    const imageIds = await markForReread(id);
    if (!imageIds) throw new NotFoundError("That garment is not in this closet.");

    const accountId = await currentAccountId();
    // Not awaited: same reasoning as /api/capture. The garment shows as being
    // read, and the answer arrives when it arrives.
    void ensureAnalysis(imageIds.slice(0, 3), { accountId });

    return ok({ id, photos: imageIds.length });
  } catch (err) {
    return handleError(err);
  }
}
