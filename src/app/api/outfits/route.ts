import { handleError, ok } from "@/lib/api";
import { createOutfit, listOutfits } from "@/lib/outfits/repo";
import { CreateOutfitSchema, ListOutfitsQuerySchema } from "./schema";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const params = Object.fromEntries(new URL(request.url).searchParams);
    const { limit, archived } = ListOutfitsQuerySchema.parse(params);
    const outfits = await listOutfits(limit, archived === "1" ? "archived" : "active");
    return ok({ outfits });
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(request: Request) {
  try {
    const input = CreateOutfitSchema.parse(await request.json());
    const outfit = await createOutfit(input);
    return ok(outfit, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}
