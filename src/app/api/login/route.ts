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
export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const { password, next } = LoginInput.parse({
      password: form.get("password"),
      next: form.get("next") ?? undefined,
    });

    const configured = configuredPassword();
    if (!configured) {
      // No gate is configured, so there is nothing to log in to.
      return NextResponse.redirect(new URL(next || "/closet", req.url), 303);
    }

    if (password !== configured) {
      const url = new URL("/login", req.url);
      url.searchParams.set("error", "1");
      if (next) url.searchParams.set("next", next);
      return NextResponse.redirect(url, 303);
    }

    // Only ever relative destinations: an open redirect here would let a link
    // bounce someone off this host with their cookie already set.
    const destination = next && next.startsWith("/") && !next.startsWith("//") ? next : "/closet";
    const res = NextResponse.redirect(new URL(destination, req.url), 303);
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
