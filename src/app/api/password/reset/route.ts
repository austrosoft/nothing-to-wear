import { z } from "zod";
import { NextResponse } from "next/server";
import { SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth";
import { handleError } from "@/lib/api";
import { clientAddress } from "@/lib/invite";
import { consumeReset } from "@/lib/password-reset";
import { tooManyAttempts } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Input = z.object({
  token: z.string().max(200).default(""),
  password: z.string().max(400).default(""),
});

function seeOther(location: string): NextResponse {
  // Relative, for the reason written out in the login route.
  return new NextResponse(null, { status: 303, headers: { Location: location } });
}

/**
 * Spends a reset link. Reachable signed-out (middleware's OPEN_PATHS) — the
 * person using it is, by definition, unable to sign in.
 *
 * A plain form post answered with a redirect, like login: the screen that
 * gets somebody back into their closet should not depend on JavaScript.
 *
 * Rate limited by address. A 256-bit token cannot be guessed, so this is not
 * the security — it stops a loop hammering scrypt.
 */
export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const { token, password } = Input.parse({
      token: form.get("token") ?? undefined,
      password: form.get("password") ?? undefined,
    });

    const retry = (why: string) =>
      seeOther(`/reset?token=${encodeURIComponent(token)}&why=${encodeURIComponent(why)}`);

    if (tooManyAttempts(`reset:${clientAddress(req)}`, { limit: 20 })) {
      return retry("Too many attempts. Give it a few minutes.");
    }

    const result = await consumeReset(token, password, req.headers.get("user-agent") ?? undefined);
    if (!result.ok) {
      if (result.reason === "password") return retry(result.message);
      return seeOther("/reset?expired=1");
    }

    // The account id, never the email or the token — the /api/log rule.
    console.warn(`[reset] password set by link account=${result.accountId}; every older session ended`);

    const res = seeOther("/closet?reset=1");
    res.cookies.set(SESSION_COOKIE, result.sessionToken, sessionCookieOptions(req));
    return res;
  } catch (err) {
    return handleError(err);
  }
}
