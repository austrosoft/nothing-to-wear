import { z } from "zod";
import { handleError, ok } from "@/lib/api";
import { currentAccountId } from "@/lib/accounts";
import { lookPreviewState, previewLook } from "@/lib/ai/tryon";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** An image model can take tens of seconds; the default would cut it off. */
export const maxDuration = 120;

const ItemIds = z.array(z.string().trim().min(1).max(64)).min(1).max(12);

const Body = z.object({
  itemIds: ItemIds,
  regenerate: z.boolean().optional(),
});

/**
 * "Preview how I look" (preview-01) — a picture of the signed-in account's
 * kept photo wearing exactly these garments, KEPT under the set's signature
 * so a stylist look and every saved outfit with the same pieces share it.
 *
 * POST `{ itemIds, regenerate? }`. A kept preview comes back with NO model
 * call unless `regenerate`. A garment that is not in this closet: 404 before
 * anything is spent. No key 503, no kept photo 400, caps 429, a safety block
 * 422 — each with a sentence. See `previewLook` in `lib/ai/tryon.ts`.
 */
export async function POST(req: Request) {
  try {
    await currentAccountId();
    const { itemIds, regenerate } = Body.parse(await req.json());
    return ok(await previewLook(itemIds, { regenerate }));
  } catch (err) {
    return handleError(err);
  }
}

/**
 * GET `?items=a,b,c` — what the control needs before any tap: the kept
 * preview for that set or null, whether a photo is kept, the estimate. Never
 * calls a model. Ids not in this closet simply find nothing.
 */
export async function GET(req: Request) {
  try {
    const accountId = await currentAccountId();
    const raw = new URL(req.url).searchParams.get("items") ?? "";
    const itemIds = ItemIds.parse(raw.split(",").filter(Boolean));
    return ok(await lookPreviewState(accountId, itemIds));
  } catch (err) {
    return handleError(err);
  }
}
