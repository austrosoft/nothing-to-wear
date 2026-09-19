import { z } from "zod";
import { eq } from "drizzle-orm";
import { ok, fail, handleError } from "@/lib/api";
import { hashPassword } from "@/lib/auth";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { requireOwner } from "@/lib/owner";
import { tooManyAttempts } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Input = z.object({
  accountId: z.string().min(1).max(64),
  password: z.string().min(8, "At least 8 characters").max(200),
});

/**
 * Sets an account's password, as the owner.
 *
 * The in-app half of the `CLOTHER_RESET_*` break-glass, and it does NOT
 * replace it: this one needs a working owner session, and the case it cannot
 * serve is the owner being locked out himself — which is one typo away at all
 * times. Break-glass must not depend on being able to log in. Both exist on
 * purpose.
 *
 * It does not ask for the owner's own password. `/api/password` does, because
 * there a session is a browser somebody left unlocked; here the session IS the
 * credential for the console and asking again would only prove the same fact
 * twice. What stands in for it is that the console does not exist for anyone
 * else, and that every use is logged.
 */
export async function POST(req: Request) {
  try {
    const owner = await requireOwner();
    const { accountId, password } = Input.parse(await req.json());

    // Logged on the way in, for the reason written out in the email route.
    console.warn(
      `[admin] ${owner.accountId} asks to set the password of "${accountId}"`,
    );

    if (
      tooManyAttempts(`admin:${owner.accountId}`, {
        limit: 30,
        windowMs: 15 * 60 * 1000,
      })
    ) {
      console.warn("[admin] refused: rate limited");
      return fail("Too many changes. Give it a few minutes.", 429);
    }

    const db = await getDb();
    const [account] = await db
      .select({ id: t.accounts.id })
      .from(t.accounts)
      .where(eq(t.accounts.id, accountId))
      .limit(1);
    if (!account) {
      console.warn(`[admin] refused: no account with id "${accountId}"`);
      return fail("No such account.", 404);
    }

    await db
      .update(t.accounts)
      .set({ passwordHash: await hashPassword(password) })
      .where(eq(t.accounts.id, accountId));

    /*
     * EVERY SESSION FOR THAT ACCOUNT DIES, the rule `/api/password` already
     * lives by: a password is set when access is in doubt, so leaving anybody
     * signed in on the old one is the outcome it must not produce. Setting
     * somebody else's password is the strongest version of that — whoever was
     * using it is precisely who should stop.
     *
     * The owner's own session is untouched unless he is resetting himself, in
     * which case he is signed out too, which is correct and survivable: he
     * knows the password he just typed.
     */
    const killed = await db
      .delete(t.sessions)
      .where(eq(t.sessions.accountId, accountId));

    // Never the password, in a line that goes to a log store.
    console.warn(
      `[admin] ${owner.accountId} set the password of "${accountId}" and ended ` +
        `${killed.rowsAffected ?? 0} session(s)`,
    );

    return ok({ accountId });
  } catch (err) {
    return handleError(err);
  }
}
