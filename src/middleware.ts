import { NextResponse, type NextRequest } from "next/server";
import { AUTH_COOKIE, configuredPassword, passwordToken, tokensMatch } from "@/lib/auth";

/**
 * Paths the gate never challenges.
 *
 * `/api/health` is first for a reason: it is the deploy healthcheck, and
 * Railway's probe carries no cookie. Gating it would redirect the probe, the
 * deploy would never be promoted, and the app would freeze on its last good
 * version with no obvious cause.
 */
const OPEN_PATHS = ["/api/health", "/api/version", "/login", "/api/login"];

/** Static assets and icons — no secrets, and gating them breaks the login page. */
const OPEN_PREFIXES = ["/_next/", "/icon", "/apple-icon", "/favicon"];

export async function middleware(req: NextRequest) {
  const password = configuredPassword();
  if (!password) return NextResponse.next();

  const { pathname } = req.nextUrl;
  if (OPEN_PATHS.includes(pathname)) return NextResponse.next();
  if (OPEN_PREFIXES.some((p) => pathname.startsWith(p))) return NextResponse.next();
  if (pathname === "/manifest.webmanifest") return NextResponse.next();

  const expected = await passwordToken(password);
  if (tokensMatch(req.cookies.get(AUTH_COOKIE)?.value, expected)) {
    return NextResponse.next();
  }

  // An API call gets a status it can act on; a page gets the login screen.
  if (pathname.startsWith("/api/")) {
    return NextResponse.json(
      { ok: false, error: "This Clother needs its password." },
      { status: 401 },
    );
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
