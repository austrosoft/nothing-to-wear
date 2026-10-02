import { z } from "zod";
import { fail, handleError, ok } from "@/lib/api";
import { setOutfitsBeta } from "@/lib/accounts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.object({ on: z.boolean() });

/** The Outfits header's "New outfits (beta)" switch. Saves on tap. */
export async function POST(req: Request) {
  try {
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return fail("Say on or off.", 400);
    await setOutfitsBeta(parsed.data.on);
    return ok({ on: parsed.data.on });
  } catch (err) {
    return handleError(err);
  }
}
