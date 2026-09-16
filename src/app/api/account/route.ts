import { NextResponse } from "next/server";
import { z } from "zod";
import { ACCOUNT_COOKIE, ACCOUNTS, isAccountId } from "@/lib/accounts";
import { fail } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SwitchInput = z.object({
  account: z.enum(ACCOUNTS.map((a) => a.id) as [string, ...string[]]),
  next: z.string().optional(),
});

/**
 * Switches which closet you are looking at.
 *
 * A form post rather than fetch, and a relative redirect, for the same reasons
 * as the login route: it works without JavaScript, and `req.url` in a route
 * handler is the address the server is BOUND to, which behind a proxy sent the
 * phone to 0.0.0.0:8080 once already.
 */
export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const { account, next } = SwitchInput.parse({
      account: form.get("account"),
      next: form.get("next") ?? undefined,
    });
    if (!isAccountId(account)) return fail("Unknown closet", 422);

    const destination = next && next.startsWith("/") && !next.startsWith("//") ? next : "/closet";
    const res = new NextResponse(null, { status: 303, headers: { Location: destination } });
    res.cookies.set(ACCOUNT_COOKIE, account, {
      httpOnly: true,
      sameSite: "lax",
      secure: req.headers.get("x-forwarded-proto") === "https",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
    return res;
  } catch {
    return fail("Could not switch closet", 400);
  }
}
