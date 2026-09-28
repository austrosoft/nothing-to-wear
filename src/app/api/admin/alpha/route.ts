import { z } from "zod";
import { ok, fail, handleError } from "@/lib/api";
import { requireOwner } from "@/lib/owner";
import { setAlphaAccess } from "@/lib/stylist-version";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Input = z.object({
  accountId: z.string().min(1).max(64),
  access: z.boolean(),
});

/**
 * Grants or revokes the alpha stylist for one account, as the owner.
 *
 * "He tries it first, then turns it on for her. Nobody else ever sees a
 * switch." Gated on its own like every /api/admin route — a page gate
 * protects a page, not a POST endpoint — and a stranger gets 404.
 */
export async function POST(req: Request) {
  try {
    const owner = await requireOwner();
    const { accountId, access } = Input.parse(await req.json());
    if (!(await setAlphaAccess(accountId, access))) {
      return fail("No such account.", 404);
    }
    console.warn(
      `[admin] ${owner.accountId} ${access ? "granted" : "revoked"} alpha stylist for "${accountId}"`,
    );
    return ok({ accountId, access });
  } catch (err) {
    return handleError(err);
  }
}
