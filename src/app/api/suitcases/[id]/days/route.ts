import { fail, handleError, ok } from "@/lib/api";
import { setPlannedDay } from "@/lib/outfits/suitcases";
import { PlannedDaySchema } from "../../schema";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** Which day one look in this suitcase is for. `day: null` takes it off. */
export async function PUT(request: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const { outfitId, day } = PlannedDaySchema.parse(await request.json());
    return (await setPlannedDay(id, outfitId, day))
      ? ok({ outfitId, day })
      : fail("That look is not in this suitcase", 404);
  } catch (err) {
    return handleError(err);
  }
}
