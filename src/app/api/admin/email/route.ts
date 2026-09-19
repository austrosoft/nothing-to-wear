import { z } from "zod";
import { eq } from "drizzle-orm";
import { ok, fail, handleError } from "@/lib/api";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { isUniqueConstraintError } from "@/lib/errors";
import { requireOwner } from "@/lib/owner";
import { tooManyAttempts } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Input = z.object({
  accountId: z.string().min(1).max(64),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("That does not look like an email")
    .max(200),
});

/**
 * Corrects an account's address, as the owner.
 *
 * This is the route the whole console exists for: "I think I mistyped your
 * email." One wrong character silently became the only way into an account,
 * and nothing in the app could read it back or put it right.
 *
 * GATED ON ITS OWN, not by the page that links to it. A page gate protects a
 * page; this is a POST endpoint anybody can call directly, and "the UI does
 * not show the button" has never stopped anyone. `requireOwner()` throws a
 * NotFoundError, so a stranger gets a 404 here exactly as they do from the
 * page — the same reasoning `/api/images/[id]` uses, and for the same reason:
 * a 403 confirms the thing exists.
 */
export async function POST(req: Request) {
  try {
    const owner = await requireOwner();
    const { accountId, email } = Input.parse(await req.json());

    /*
     * EVERY ATTEMPT IS LOGGED, not just the ones that work.
     *
     * The first version logged only success and returned before that line on
     * every refusal — so when "I keep typing it but nothing updates" came in,
     * the log could prove the write had not happened and could not say why: a
     * 409, a 404 and a button that never fired all leave exactly the same
     * trace, which is none. An instrument that records only the happy path
     * cannot diagnose the unhappy one, which is the only time anybody reads
     * it.
     */
    console.warn(
      `[admin] ${owner.accountId} asks to change the address of "${accountId}"`,
    );

    /*
     * Keyed on the OWNER, not the target. There is one owner, so this is a
     * bound on the console itself rather than on any account — and keying it
     * on the target would let a loop walk the table a few tries per account.
     */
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
      .select({ id: t.accounts.id, email: t.accounts.email })
      .from(t.accounts)
      .where(eq(t.accounts.id, accountId))
      .limit(1);
    if (!account) {
      console.warn(`[admin] refused: no account with id "${accountId}"`);
      return fail("No such account.", 404);
    }

    try {
      await db
        .update(t.accounts)
        .set({ email })
        .where(eq(t.accounts.id, accountId));
    } catch (err) {
      /*
       * Walks the `cause` chain rather than matching `err.message`: Drizzle
       * wraps the driver error and the message reads "Failed query: update
       * accounts...", with UNIQUE nowhere in it. That exact regex was
       * unreachable in the signup route for weeks.
       */
      if (isUniqueConstraintError(err)) {
        console.warn(
          "[admin] refused: that address already belongs to another account",
        );
        return fail("Another account already uses that address.", 409);
      }
      throw err;
    }

    /*
     * `console.warn` so it reaches Railway's stream, naming the actor, the
     * target and what changed. An admin action nobody can reconstruct
     * afterwards is the kind of power that quietly becomes a question nobody
     * can answer — and the old address is the thing you would want most.
     */
    console.warn(
      `[admin] ${owner.accountId} changed the address of "${accountId}" ` +
        `from ${account.email ?? "(none)"} to ${email}`,
    );

    /*
     * SESSIONS SURVIVE. The same line `/api/account` draws: changing an
     * address is housekeeping, and signing somebody's phone out over a typo
     * being corrected would be a punishment. A password set is the other
     * route, and that one does end them.
     */
    return ok({ accountId, email });
  } catch (err) {
    return handleError(err);
  }
}
