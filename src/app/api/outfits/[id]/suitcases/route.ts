import { fail, handleError, ok } from "@/lib/api";
import { setOutfitSuitcases, suitcasesForOutfit } from "@/lib/outfits/suitcases";
import { OutfitSuitcasesSchema } from "@/app/api/suitcases/schema";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, ctx: Ctx) {
  try {
    const ids = await suitcasesForOutfit((await ctx.params).id);
    return ids ? ok({ suitcaseIds: ids }) : fail("Outfit not found", 404);
  } catch (err) {
    return handleError(err);
  }
}

/**
 * Puts the outfit in exactly these suitcases. One request for the whole
 * sheet, so Cancel can mean cancel: nothing is written until Done.
 */
export async function PUT(request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const { suitcaseIds } = OutfitSuitcasesSchema.parse(await request.json());
    const result = await setOutfitSuitcases(id, suitcaseIds);
    return result === "not-found" ? fail("Outfit or suitcase not found", 404) : ok({ suitcaseIds: result });
  } catch (err) {
    return handleError(err);
  }
}
