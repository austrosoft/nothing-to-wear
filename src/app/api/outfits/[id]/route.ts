import { fail, handleError, ok } from "@/lib/api";
import { deleteOutfit, getOutfit, markWorn, updateOutfit } from "@/lib/outfits/repo";
import { UpdateOutfitSchema } from "../schema";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const outfit = await getOutfit(id);
    return outfit ? ok(outfit) : fail("Outfit not found", 404);
  } catch (err) {
    return handleError(err);
  }
}

export async function PATCH(request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const { worn, ...fields } = UpdateOutfitSchema.parse(await request.json());

    // `worn` is not a column — it is the markWorn gesture, which also bumps
    // every piece's wear count. Apply edits first so a combined request saves
    // the outfit the user actually wore.
    const hasEdits = Object.values(fields).some((value) => value !== undefined);
    if (hasEdits) {
      const updated = await updateOutfit(id, fields);
      if (!updated) return fail("Outfit not found", 404);
    } else if (!(await getOutfit(id))) {
      return fail("Outfit not found", 404);
    }

    if (worn) await markWorn(id);

    const outfit = await getOutfit(id);
    return outfit ? ok(outfit) : fail("Outfit not found", 404);
  } catch (err) {
    return handleError(err);
  }
}

export async function DELETE(_request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const deleted = await deleteOutfit(id);
    return deleted ? ok({ id }) : fail("Outfit not found", 404);
  } catch (err) {
    return handleError(err);
  }
}
