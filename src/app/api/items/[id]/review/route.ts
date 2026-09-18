import { z } from "zod";
import { handleError, ok } from "@/lib/api";
import { NotFoundError } from "@/lib/errors";
import { markReviewed, type ReviewVia } from "@/lib/items/repo";

export const runtime = "nodejs";

/*
 * Only the two ways a person can leave a label alone are accepted here.
 * `edited` belongs to PATCH /api/items/[id] — the route that actually took her
 * answer — and `dismissed` belongs to the bulk route, which is not something
 * one garment can claim about itself.
 */
const ACCEPTED = ["confirmed", "opened"] as const satisfies readonly ReviewVia[];

const Body = z.object({
  via: z.enum(ACCEPTED).default("confirmed"),
});

/**
 * "I have dealt with this label" — by agreeing with it, or just by looking.
 *
 * Separate from PATCH /api/items/[id] because accepting a label unchanged is
 * not an edit, and making her change something to signal agreement would be a
 * strange thing to ask. All three routes take the garment out of the review
 * queue; they differ in what they record about how, which is what keeps a
 * glance from being counted as an endorsement.
 *
 * An empty body still means "confirmed": the review deck's one-tap yes sends
 * nothing, and that call predates `via`.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const raw = await request.json().catch(() => ({}));
    const { via } = Body.parse(raw ?? {});
    if (!(await markReviewed(id, via)))
      throw new NotFoundError("That garment is not in this closet.");
    return ok({ id, reviewed: true, via });
  } catch (err) {
    return handleError(err);
  }
}
