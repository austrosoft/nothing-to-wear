import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/lib/session-cookie";

/**
 * Paths the gate never challenges.
 *
 * `/api/health` is first for a reason: it is the deploy healthcheck, and
 * Railway's probe carries no cookie. Gating it would redirect the probe, the
 * deploy would never be promoted, and the app would freeze on its last good
 * version with no obvious cause.
 */
const OPEN_PATHS = [
  "/api/health",
  "/api/version",
  "/login",
  "/api/login",
  "/signup",
  "/api/signup",
  // reset-01: whoever uses these cannot sign in — that is why they are here.
  "/forgot",
  "/reset",
  "/api/password/reset",
];

/** Static assets and icons — no secrets, and gating them breaks the login page. */
const OPEN_PREFIXES = ["/_next/", "/icon", "/apple-icon", "/favicon"];

/**
 * THIS IS THE FRONT DOOR, NOT THE LOCK ON THE WARDROBE.
 *
 * Middleware runs on the Edge runtime, which has no `node:crypto` and no
 * database client, so it cannot tell a real session token from a made-up one.
 * It therefore asks the only question it can answer — does this browser carry a
 * session cookie at all — and sends anyone without one to the login screen.
 * That is a redirect for the logged-out, not a security boundary.
 *
 * The boundary is `currentAccountId()`, which runs in Node, looks the token up,
 * and throws a 401 when it does not resolve. Every repository read already
 * calls it, so a forged cookie gets past this file and then finds nothing:
 * isolation is a property of the data path rather than a checklist of routes.
 *
 * Splitting it this way is deliberate rather than a workaround. A cheap check
 * here keeps a DB query off every static-ish request, and putting the
 * authoritative check where the data is means the answer cannot drift from the
 * thing it protects.
 */
export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (OPEN_PATHS.includes(pathname)) return NextResponse.next();
  if (OPEN_PREFIXES.some((p) => pathname.startsWith(p))) return NextResponse.next();
  if (pathname === "/manifest.webmanifest") return NextResponse.next();

  if (req.cookies.get(SESSION_COOKIE)?.value) return NextResponse.next();

  /*
   * The try-on lab may also be called with an `x-lab-token` header instead of
   * a session (tryon-01, for experiments run from the test service). Only the
   * header's PRESENCE is checked here — the route compares it, timing-safe,
   * against CLOTHER_TRYON_LAB_TOKEN and 404s unless the lab is switched on.
   */
  if (pathname === "/api/try-on/lab" && req.headers.get("x-lab-token")) {
    return NextResponse.next();
  }

  // An API call gets a status it can act on; a page gets the login screen.
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ ok: false, error: "Sign in first." }, { status: 401 });
  }

  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  url.searchParams.set("next", pathname + req.nextUrl.search);
  return NextResponse.redirect(url);
}

export const config = {
  // Everything except the build output and the files Next serves from the
  // filesystem root; the checks above handle the rest.
  matcher: ["/((?!_next/static|_next/image).*)"],
};
