import { z } from "zod";
import { fail, handleError, ok } from "@/lib/api";
import { deleteWear, updateWear } from "@/lib/outfits/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Correcting one wearing.
 *
 * "Maybe I've decided I didn't like it. Change the date if I decided, oops, I
 * put it on the wrong day. Like I wore it yesterday."
 *
 * Every field optional, because the three reasons to open this screen are
 * independent: the day was wrong, the thumb was wrong, or she has something to
 * add. Sending none of them is a 400 rather than a silent success — see the
 * account screen for what a save that reports nothing feels like.
 */
const Input = z.object({
  wornOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "wornOn is a date, YYYY-MM-DD")
    .optional(),
  note: z.string().max(2000).nullish(),
  verdict: z.enum(["up", "down"]).nullish(),
});

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const parsed = Input.safeParse(await request.json());
    if (!parsed.success) {
      return fail(parsed.error.issues[0]?.message ?? "Check those details", 422);
    }
    if (Object.keys(parsed.data).length === 0) return fail("Nothing to change.", 400);

    const changed = await updateWear(id, parsed.data);
    return changed ? ok({ id }) : fail("That wearing is not in this closet.", 404);
  } catch (err) {
    return handleError(err);
  }
}

export async function DELETE(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const removed = await deleteWear(id);
    return removed ? ok({ id }) : fail("That wearing is not in this closet.", 404);
  } catch (err) {
    return handleError(err);
  }
}
