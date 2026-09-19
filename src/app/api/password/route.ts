import { z } from "zod";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import {
  createSession,
  hashPassword,
  SESSION_COOKIE,
  sessionCookieOptions,
  verifyPassword,
} from "@/lib/auth";
import { currentAccount } from "@/lib/accounts";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { handleError } from "@/lib/api";
import { tooManyAttempts } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Input = z.object({
  current: z.string().min(1, "Enter your current password").max(200),
  next: z.string().min(8, "At least 8 characters").max(200),
});

function seeOther(location: string): NextResponse {
  // Relative, for the reason written out in the login route.
  return new NextResponse(null, { status: 303, headers: { Location: location } });
}

/**
 * `failed=password`, so the banner at the top of the account screen can name
 * which form it is about. A shared `?error=` let one form's sentence appear
 * under the other's heading — see the comment on that banner.
 */
const back = (message: string) =>
  seeOther(`/account?failed=password&why=${encodeURIComponent(message)}`);

/**
 * Changing a password, knowing the old one.
 *
 * Not the emailed forgot-password flow — that was deferred and needs a mail
 * provider. This is the other half and it was the more urgent one: the account
 * port set the owner's password from an environment variable, and without this
 * there was no way to change it afterwards. Telling somebody to rotate a
 * credential while giving them no means to do it is worse than not mentioning
 * it, because it reads as handled.
 *
 * THE CURRENT PASSWORD IS REQUIRED even though the session already proves who
 * this is. A session is a browser somebody left unlocked; a password is the
 * person. Without this, a borrowed phone turns an afternoon's access into a
 * permanent account takeover.
 */
export async function POST(req: Request) {
  try {
    const user = await currentAccount();
    if (!user) return seeOther("/login");

    const form = await req.formData();
    const parsed = Input.safeParse({ current: form.get("current"), next: form.get("next") });
    if (!parsed.success) return back(parsed.error.issues[0]?.message ?? "Check those details");

    if (tooManyAttempts(`password:${user.accountId}`)) return back("Too many attempts. Try later.");

    const db = await getDb();
    const [account] = await db
      .select()
      .from(t.accounts)
      .where(eq(t.accounts.id, user.accountId))
      .limit(1);

    if (!account || !(await verifyPassword(parsed.data.current, account.passwordHash))) {
      return back("That is not your current password.");
    }

    await db
      .update(t.accounts)
      .set({ passwordHash: await hashPassword(parsed.data.next) })
      .where(eq(t.accounts.id, user.accountId));

    /*
     * EVERY SESSION DIES, INCLUDING THIS ONE, and then this browser gets a new
     * one.
     *
     * Changing a password is what someone does when they think another person
     * has it, so leaving that person signed in is the single outcome this must
     * not produce. Keeping the current session and deleting the rest would work
     * too, and this way the rule is "all of them" with no exception to get
     * wrong — the replacement below is one insert.
     */
    await db.delete(t.sessions).where(eq(t.sessions.accountId, user.accountId));

    const token = await createSession(user.accountId, req.headers.get("user-agent") ?? undefined);
    const res = seeOther("/account?changed=1");
    res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(req));
    return res;
  } catch (err) {
    return handleError(err);
  }
}
