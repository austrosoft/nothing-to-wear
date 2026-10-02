import { fail, handleError, ok } from "@/lib/api";
import { deleteSuitcase, getSuitcase, renameSuitcase } from "@/lib/outfits/suitcases";
import { SuitcaseNameSchema } from "../schema";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

// Another closet's suitcase is the same 404 as one that does not exist.
const NOT_FOUND = "Suitcase not found";

export async function GET(_request: Request, ctx: Ctx) {
  try {
    const suitcase = await getSuitcase((await ctx.params).id);
    return suitcase ? ok(suitcase) : fail(NOT_FOUND, 404);
  } catch (err) {
    return handleError(err);
  }
}

export async function PATCH(request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const { name } = SuitcaseNameSchema.parse(await request.json());
    const suitcase = await renameSuitcase(id, name);
    return suitcase ? ok(suitcase) : fail(NOT_FOUND, 404);
  } catch (err) {
    return handleError(err);
  }
}

/** Deletes the suitcase only. Its looks stay exactly where they were. */
export async function DELETE(_request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    return (await deleteSuitcase(id)) ? ok({ id }) : fail(NOT_FOUND, 404);
  } catch (err) {
    return handleError(err);
  }
}
