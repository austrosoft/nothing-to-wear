import { z } from "zod";
import { ok, handleError } from "@/lib/api";
import { STYLIST_VERSIONS, setStylistVersion } from "@/lib/stylist-version";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Input = z.object({ version: z.enum(STYLIST_VERSIONS) });

/**
 * "New stylist (alpha)" on or off, for the signed-in account.
 *
 * 404 without the owner's grant (see `setStylistVersion`). Switching writes
 * nothing else: both stylists save to the same `outfits` table, so there is
 * nothing to migrate and nothing lost either way.
 */
export async function POST(req: Request) {
  try {
    const { version } = Input.parse(await req.json());
    await setStylistVersion(version);
    return ok({ version });
  } catch (err) {
    return handleError(err);
  }
}
