import { z } from "zod";
import { fail, handleError, ok } from "@/lib/api";
import { currentAccountId } from "@/lib/accounts";
import { GeminiNotConfiguredError, isGeminiConfigured } from "@/lib/ai/gemini";
import { runTryOn } from "@/lib/ai/tryon";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** An image model can take tens of seconds; the default would cut it off. */
export const maxDuration = 120;

/** The client downscales first; this is the ceiling for one that did not. */
const MAX_BYTES = 10 * 1024 * 1024;

const Fields = z.object({
  outfitId: z.string().trim().min(1).max(64),
});

/**
 * Virtual try-on (tryon-01): multipart `photo` + `outfitId`, back comes a
 * picture of the person wearing that look, as a data URL. Nothing is stored
 * but a cost row.
 *
 * TEMPORARY EXPERIMENT, open to ANY signed-in account by the owner's decision
 * on 2 Oct 2026 — to be removed or gated later. The gate is the session:
 * `currentAccountId()` throws a 401 for nobody, and `getOutfit()` scopes to
 * that account, so another closet's look is a 404 exactly like a missing one.
 */
export async function POST(req: Request) {
  try {
    const accountId = await currentAccountId();
    if (!isGeminiConfigured()) throw new GeminiNotConfiguredError();

    const form = await req.formData();
    const { outfitId } = Fields.parse({ outfitId: form.get("outfitId") });
    const photo = form.get("photo");
    if (!(photo instanceof File) || photo.size === 0) {
      return fail("Add a photo of yourself first.", 422);
    }
    if (photo.size > MAX_BYTES) return fail("That photo is over 10MB — try a smaller one.", 413);

    const result = await runTryOn({
      accountId,
      photo: Buffer.from(await photo.arrayBuffer()),
      outfitId,
    });
    return ok(result);
  } catch (err) {
    return handleError(err);
  }
}
