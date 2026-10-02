import { fail, handleError, ok } from "@/lib/api";
import { getSuitcase, setPacked } from "@/lib/outfits/suitcases";
import { PackedSchema } from "../../schema";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** One tick on the pack list, stored per suitcase so it survives devices. */
export async function PUT(request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const { itemId, packed } = PackedSchema.parse(await request.json());
    if (!(await setPacked(id, itemId, packed))) return fail("Suitcase not found", 404);
    const suitcase = await getSuitcase(id);
    return suitcase ? ok({ packed: suitcase.packed }) : fail("Suitcase not found", 404);
  } catch (err) {
    return handleError(err);
  }
}
