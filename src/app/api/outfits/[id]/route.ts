import { fail, handleError, ok } from "@/lib/api";
import { deleteOutfit, getOutfit, markWorn, setOutfitArchived, updateOutfit } from "@/lib/outfits/repo";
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
    const { worn, wearNote, wornOn, wearVerdict, archived, ...fields } = UpdateOutfitSchema.parse(
      await request.json(),
    );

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

    // A note without `worn` has nowhere to go: it belongs to a wearing, and no
    // wearing is being logged. Saying so beats writing it into the void.
    if (!worn && (wearNote || wornOn || wearVerdict)) {
      return fail("Wear feedback needs worn: true — it is attached to a wearing.", 400);
    }

    if (worn) await markWorn(id, { note: wearNote, wornOn, verdict: wearVerdict });

    // Archive / bring back. Account-scoped inside, so another closet's id is
    // the same 404 as one that does not exist.
    if (archived !== undefined && !(await setOutfitArchived(id, archived))) {
      return fail("Outfit not found", 404);
    }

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
