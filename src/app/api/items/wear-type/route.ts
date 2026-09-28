import { handleError, ok } from "@/lib/api";
import { setWearType } from "@/lib/items/repo";
import { BulkWearTypeSchema } from "@/lib/items/validation";

export const runtime = "nodejs";

/**
 * Work / Non-work / Anytime / clear, on every selected garment at once.
 *
 * The closet's Select mode posts here. Tagging a whole wardrobe one garment
 * at a time is the feature failing, so this is one request however many she
 * picked. Scoped to her closet inside `setWearType`.
 */
export async function POST(request: Request) {
  try {
    const { ids, wearType } = BulkWearTypeSchema.parse(await request.json());
    const updated = await setWearType(ids, wearType);
    return ok({ updated, wearType });
  } catch (err) {
    return handleError(err);
  }
}
