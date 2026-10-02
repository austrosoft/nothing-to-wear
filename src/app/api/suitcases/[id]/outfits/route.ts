import { fail, handleError, ok } from "@/lib/api";
import { setSuitcaseOutfits } from "@/lib/outfits/suitcases";
import { SuitcaseOutfitsSchema } from "../../schema";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** Puts exactly these looks in the suitcase: the "Add looks" sheet's Done. */
export async function PUT(request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const { outfitIds } = SuitcaseOutfitsSchema.parse(await request.json());
    const result = await setSuitcaseOutfits(id, outfitIds);
    return result === "not-found" ? fail("Suitcase or outfit not found", 404) : ok({ outfitIds: result });
  } catch (err) {
    return handleError(err);
  }
}
