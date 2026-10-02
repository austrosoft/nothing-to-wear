import { fail, handleError, ok } from "@/lib/api";
import { currentAccountId } from "@/lib/accounts";
import { keepTryOnPhoto, removeTryOnPhoto } from "@/lib/ai/tryon";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The client downscales first; this is the ceiling for one that did not. */
const MAX_BYTES = 10 * 1024 * 1024;

/**
 * The kept try-on photo (tryon-02). "I don't want to have to continually
 * upload a picture of myself every time. I just pick one."
 *
 * POST, multipart `photo`: keep it as this account's try-on photo, replacing
 * the old one. Answers `{ id }`, served by `/api/images/[id]`, which checks
 * ownership — another account gets the same 404 as for an id that is not real.
 *
 * DELETE: forget it. The pointer clears, and the image row and its files go
 * unless something else in the closet uses the same photo.
 *
 * No Gemini key is needed for either: keeping a photo costs nothing.
 */
export async function POST(req: Request) {
  try {
    const accountId = await currentAccountId();
    const form = await req.formData();
    const photo = form.get("photo");
    if (!(photo instanceof File) || photo.size === 0) return fail("Choose a photo of yourself.", 400);
    if (photo.size > MAX_BYTES) return fail("That photo is over 10MB — try a smaller one.", 413);
    const id = await keepTryOnPhoto(accountId, Buffer.from(await photo.arrayBuffer()), photo.type);
    return ok({ id });
  } catch (err) {
    return handleError(err);
  }
}

export async function DELETE() {
  try {
    const accountId = await currentAccountId();
    const removed = await removeTryOnPhoto(accountId);
    return ok({ removed });
  } catch (err) {
    return handleError(err);
  }
}
