import { z } from "zod";
import { eq } from "drizzle-orm";
import { ok, fail, handleError } from "@/lib/api";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { requireOwner } from "@/lib/owner";
import { tooManyAttempts } from "@/lib/rate-limit";
import { createReset, publicOrigin, RESET_TTL_SECONDS } from "@/lib/password-reset";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Input = z.object({ accountId: z.string().min(1).max(64) });

/**
 * A one-time reset link for an account, made by the owner (reset-01).
 *
 * This IS the password reset: no email is sent (Railway blocks SMTP below
 * Pro, and the owner chose this for ~5 resets a year). He copies the link
 * and sends it however he talks to that person.
 *
 * GATED ON ITS OWN, like every admin route — `requireOwner()` throws a 404 for
 * anyone else. The link is returned ONCE and stored only as a hash, so a
 * reload of /admin cannot show it again and nothing can.
 *
 * It does not end sessions: making a link changes nothing until somebody
 * opens it, and spending it ends them all.
 */
export async function POST(req: Request) {
  try {
    const owner = await requireOwner();
    const { accountId } = Input.parse(await req.json());

    if (tooManyAttempts(`admin:${owner.accountId}`, { limit: 30, windowMs: 15 * 60 * 1000 })) {
      console.warn("[admin] refused: rate limited");
      return fail("Too many changes. Give it a few minutes.", 429);
    }

    const db = await getDb();
    const [account] = await db
      .select({ id: t.accounts.id })
      .from(t.accounts)
      .where(eq(t.accounts.id, accountId))
      .limit(1);
    if (!account) return fail("No such account.", 404);

    const token = await createReset(accountId, "owner");
    // Never the token, in a line that goes to a log store.
    console.warn(`[admin] ${owner.accountId} made a reset link for "${accountId}"`);

    return ok({
      link: `${publicOrigin(req)}/reset?token=${token}`,
      expiresInSeconds: RESET_TTL_SECONDS,
    });
  } catch (err) {
    return handleError(err);
  }
}
