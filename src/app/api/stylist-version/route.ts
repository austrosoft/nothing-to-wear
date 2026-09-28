import { z } from "zod";
import { ok, handleError } from "@/lib/api";
import { STYLIST_VERSIONS, setStylistVersion } from "@/lib/stylist-version";
import { SWITCH_SOURCES } from "@/lib/stylist-events-shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Input = z.object({
  version: z.enum(STYLIST_VERSIONS),
  /** Which switch was tapped, for stickiness. */
  source: z.enum(SWITCH_SOURCES).default("header"),
});

/**
 * "New stylist (alpha)" on or off, for the signed-in account.
 *
 * Open to every account since alpha-02. Switching writes the choice and one
 * `version.switch` event, nothing else: both stylists save to the same
 * `outfits` table, so there is nothing to migrate and nothing lost.
 */
export async function POST(req: Request) {
  try {
    const { version, source } = Input.parse(await req.json());
    const { changed } = await setStylistVersion(version, source);
    return ok({ version, changed });
  } catch (err) {
    return handleError(err);
  }
}
