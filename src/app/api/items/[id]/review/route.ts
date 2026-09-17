import { handleError, ok } from "@/lib/api";
import { NotFoundError } from "@/lib/errors";
import { markReviewed } from "@/lib/items/repo";

export const runtime = "nodejs";

/**
 * "Yes, that label is right."
 *
 * Separate from PATCH /api/items/[id] because accepting a label unchanged is
 * not an edit, and making her change something to signal agreement would be a
 * strange thing to ask. Both routes leave the garment out of the review queue.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!(await markReviewed(id))) throw new NotFoundError("That garment is not in this closet.");
    return ok({ id, reviewed: true });
  } catch (err) {
    return handleError(err);
  }
}
