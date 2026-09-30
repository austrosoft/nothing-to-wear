import { fail, handleError } from "@/lib/api";
import { requireOwner } from "@/lib/owner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * RETIRED (alpha-13 f, 30 Sep): the per-account "New stylist (beta)" grant.
 * Every account has the one stylist now, and /admin no longer shows the
 * toggle. Still gated like every /api/admin route, so a stranger gets the
 * same 404 as ever and the owner gets a 404 that says why.
 */
export async function POST() {
  try {
    await requireOwner();
    return fail("The beta switch was retired on 30 Sep: every account has the one stylist.", 404);
  } catch (err) {
    return handleError(err);
  }
}
