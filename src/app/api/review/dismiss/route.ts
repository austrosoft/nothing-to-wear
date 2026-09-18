import { handleError, ok } from "@/lib/api";
import { dismissReviewQueue } from "@/lib/items/repo";

export const runtime = "nodejs";

/**
 * Puts the whole review queue down.
 *
 * No body and nothing to get wrong: it clears exactly the AI labels nobody has
 * confirmed in THIS closet, leaves failed reads alone (they have no label to
 * dismiss), and marks every row `dismissed` so the closet can show them again.
 * Returns how many, because the screen has to say what just happened.
 */
export async function POST() {
  try {
    return ok({ dismissed: await dismissReviewQueue() });
  } catch (err) {
    return handleError(err);
  }
}
