import { fail, handleError, ok } from "@/lib/api";
import { deleteOutfit, getOutfit, markWorn, setOutfitArchived, updateOutfit } from "@/lib/outfits/repo";
import { UpdateOutfitSchema } from "../schema";
import { lookSignature } from "@/lib/ai/stylist-alpha-types";
import { refreshOutfitDescription, type RedescribeResult } from "@/lib/ai/redescribe";
import { sourceAfterPieceChange } from "@/lib/outfits/source";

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
    const before = await getOutfit(id);
    if (!before) return fail("Outfit not found", 404);

    /*
     * WHAT CHANGED, decided against the row as it was (outfit-edit-01).
     *
     * The pieces count only as a SET (`lookSignature`): the builder re-sends
     * every piece on every save, so "pieces present" is not "pieces changed",
     * and a rename or a re-sort is not a different outfit. A changed set
     * makes a stylist look `ai_inspired` (one way, never back) and sends a
     * look that has a "Why this works" off to be re-described.
     *
     * A name that differs from the stored one is HERS from now on, and the
     * re-description will never overwrite it.
     */
    const piecesChanged =
      fields.pieces !== undefined && lookSignature(fields.pieces) !== lookSignature(before.pieces);
    const renamed = fields.name !== undefined && fields.name !== before.name;
    if (hasEdits) {
      const updated = await updateOutfit(id, {
        ...fields,
        ...(piecesChanged ? { source: sourceAfterPieceChange(before.source) } : {}),
        ...(renamed ? { nameBy: "her" } : {}),
      });
      if (!updated) return fail("Outfit not found", 404);
    }

    // After the edit has committed, so a failed or slow model can never cost
    // her the save. A failure clears the stale sentence; it never throws.
    let description: RedescribeResult | null = null;
    if (piecesChanged && before.rationale) description = await refreshOutfitDescription(id);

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
    return outfit ? ok({ ...outfit, description }) : fail("Outfit not found", 404);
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
