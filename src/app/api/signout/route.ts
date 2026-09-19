import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { destroySession, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth";
import { handleError } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Signing out, as a POST from a plain form.
 *
 * Its own route rather than a DELETE on /api/login, because an HTML form can
 * only send GET or POST and the header's Sign out has to work without
 * JavaScript like every other control on that page.
 *
 * The session ROW is deleted, not just the cookie. Clearing the cookie alone
 * would leave a valid token in the database that anyone holding a copy could
 * keep using — which is the entire difference between signing out and hiding
 * the evidence.
 */
export async function POST(req: Request) {
  try {
    const jar = await cookies();
    await destroySession(jar.get(SESSION_COOKIE)?.value);
    const res = new NextResponse(null, { status: 303, headers: { Location: "/login" } });
    res.cookies.set(SESSION_COOKIE, "", { ...sessionCookieOptions(req), maxAge: 0 });
    return res;
  } catch (err) {
    return handleError(err);
  }
}
