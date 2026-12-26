import { z } from "zod";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import {
  createSession,
  decoyHash,
  SESSION_COOKIE,
  sessionCookieOptions,
  verifyPassword,
} from "@/lib/auth";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { handleError } from "@/lib/api";
import { tooManyAttempts } from "@/lib/rate-limit";
import { clientAddress } from "@/lib/invite";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LoginInput = z.object({
  email: z.string().trim().min(1, "Enter your email").max(200),
  password: z.string().min(1, "Enter your password").max(200),
  next: z.string().optional(),
  tries: z.coerce.number().int().min(0).max(99).catch(0),
});

/**
 * Email and password in, a session cookie out.
 *
 * Responds with a redirect rather than JSON because the login page posts a
 * plain HTML form: that keeps the one screen standing between someone and
 * their closet working even if JavaScript has not loaded, which is exactly the
 * failure that made the camera look broken on the phone once already.
 */

/**
 * Every redirect here sends a RELATIVE Location, and that is not a style
 * choice.
 *
 * `NextResponse.redirect(new URL(path, req.url))` is the obvious spelling and
 * it is broken behind a proxy: in a route handler `req.url` is the address the
 * server is bound to, not the address the browser asked for. On Railway that
 * is `0.0.0.0:8080`, so logging in bounced the phone to
 * `https://0.0.0.0:8080/closet` and Chrome showed ERR_FAILED. Reconstructing
 * the origin from `x-forwarded-host` would also work, but it means trusting a
 * header to build a URL we send someone to.
 *
 * A relative Location sidesteps both problems: RFC 7231 allows it, and the
 * browser resolves it against whatever public URL it actually used.
 */
function seeOther(location: string): NextResponse {
  return new NextResponse(null, { status: 303, headers: { Location: location } });
}

export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const { email, password, next, tries } = LoginInput.parse({
      email: form.get("email"),
      password: form.get("password"),
      next: form.get("next") ?? undefined,
      tries: form.get("tries") ?? 0,
    });

    // Only ever relative destinations: an open redirect here would let a link
    // bounce someone off this host with their cookie already set.
    // Same-site paths only. A backslash is refused too: browsers read "/\x"
    // as "//x", so "/\evil.example" was a way off the site after sign-in.
    const destination =
      next && next.startsWith("/") && !next.startsWith("//") && !next.includes("\\")
        ? next
        : "/closet";
    const back = (error: string) => {
      const params = new URLSearchParams({ error });
      if (next) params.set("next", destination);
      // How many in a row, so the third can offer the way out in place.
      if (error === "1") params.set("tries", String(tries + 1));
      return seeOther(`/login?${params}`);
    };

    if (tooManyAttempts(`login:${email.toLowerCase()}`)) return back("slow");
    // sec-01: and per address. The email bucket stops guessing ONE password;
    // it does nothing against one machine trying a common password on every
    // address it can think of. Thirty in fifteen minutes is three people's
    // worth of typos behind one home router.
    if (tooManyAttempts(`login-ip:${clientAddress(req)}`, { limit: 30 })) return back("slow");

    const db = await getDb();
    const [account] = await db
      .select()
      .from(t.accounts)
      .where(eq(t.accounts.email, email.toLowerCase()))
      .limit(1);

    /*
     * One message for "no such account" and for "wrong password", and the hash
     * is verified even when there is no account to verify it against.
     *
     * Both halves matter. Distinct messages turn the login form into a way to
     * ask whether an address has an account here, which is a thing people would
     * rather not publish. And returning early on a missing account answers in
     * microseconds where a real one takes scrypt's deliberate ~100ms, so the
     * timing says what the wording refuses to.
     */
    // A missing account (or one with no hash) still pays for a real scrypt:
    // verifyPassword returns at once on null, so a missing address used to
    // answer ~100ms faster than a wrong password (sec-01).
    const hash = account?.passwordHash || (await decoyHash());
    let ok = await verifyPassword(password, hash);
    // Phone keyboards and paste add a space nobody can see. Exactly as typed
    // goes first, so a password that really ends in one still works; and the
    // second try depends only on what was typed, never on whether the account
    // exists, so the timing still says nothing.
    if (!ok && password.trim() && password.trim() !== password) {
      ok = await verifyPassword(password.trim(), hash);
    }
    if (!account || !ok) return back("1");

    const token = await createSession(account.id, req.headers.get("user-agent") ?? undefined);
    const res = seeOther(destination);
    res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(req));
    return res;
  } catch (err) {
    return handleError(err);
  }
}
