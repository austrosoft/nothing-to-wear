import { z } from "zod";
import { NextResponse } from "next/server";
import { AUTH_COOKIE, configuredPassword, passwordToken } from "@/lib/auth";
import { fail, handleError } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LoginInput = z.object({
  password: z.string().min(1, "Enter the password"),
  next: z.string().optional(),
});

/**
 * Exchanges the password for the cookie the middleware looks for.
 *
 * Responds with a redirect rather than JSON because the login page posts a
 * plain HTML form: that keeps the one screen standing between the owner and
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
    const { password, next } = LoginInput.parse({
      password: form.get("password"),
      next: form.get("next") ?? undefined,
    });

    // Only ever relative destinations: an open redirect here would let a link
    // bounce someone off this host with their cookie already set.
    const destination = next && next.startsWith("/") && !next.startsWith("//") ? next : "/closet";

    const configured = configuredPassword();
    if (!configured) {
      // No gate is configured, so there is nothing to log in to.
      return seeOther(destination);
    }

    if (password !== configured) {
      const params = new URLSearchParams({ error: "1" });
      if (next) params.set("next", destination);
      return seeOther(`/login?${params}`);
    }

    const res = seeOther(destination);
    res.cookies.set(AUTH_COOKIE, await passwordToken(configured), {
      httpOnly: true,
      sameSite: "lax",
      // Railway terminates TLS, so the app sees http; `secure` is set from the
      // forwarded protocol rather than from NODE_ENV, which would be wrong on
      // a plain-http LAN test from the phone.
      secure: req.headers.get("x-forwarded-proto") === "https",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
    return res;
  } catch (err) {
    if (err instanceof z.ZodError) return fail("Enter the password", 422);
    return handleError(err);
  }
}
