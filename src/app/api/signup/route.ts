import { z } from "zod";
import { NextResponse } from "next/server";
import { nanoid } from "nanoid";
import { eq } from "drizzle-orm";
import { createSession, hashPassword, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { handleError } from "@/lib/api";
import { tooManyAttempts } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SignupInput = z.object({
  name: z.string().trim().min(1, "What should we call you?").max(80),
  email: z.string().trim().toLowerCase().email("That does not look like an email").max(200),
  /*
   * Eight characters, and no composition rules.
   *
   * "One capital, one number, one symbol" pushes people towards Passw0rd! and
   * away from four words they would actually remember. Length is the thing
   * that matters and the only thing asked for.
   */
  password: z.string().min(8, "At least 8 characters").max(200),
});

function seeOther(location: string): NextResponse {
  // Relative, for the reason written out in the login route.
  return new NextResponse(null, { status: 303, headers: { Location: location } });
}

const back = (message: string) => seeOther(`/signup?error=${encodeURIComponent(message)}`);

/**
 * A new person, and their empty closet.
 *
 * `trains` is 1, which is the deal he described — a free app in exchange for
 * the label corrections becoming reference data — and the signup screen says so
 * in a sentence above the button. That sentence is what makes it a deal rather
 * than collection nobody mentioned, and it is why the flag is a column rather
 * than an assumption: an account can be switched off later without rewriting
 * what the table means.
 */
export async function POST(req: Request) {
  try {
    const form = await req.formData();
    const parsed = SignupInput.safeParse({
      name: form.get("name"),
      email: form.get("email"),
      password: form.get("password"),
    });
    if (!parsed.success) return back(parsed.error.issues[0]?.message ?? "Check those details");

    const { name, email, password } = parsed.data;
    if (tooManyAttempts(`signup:${email}`)) return back("Too many attempts. Try later.");

    const db = await getDb();
    const [existing] = await db
      .select({ id: t.accounts.id })
      .from(t.accounts)
      .where(eq(t.accounts.email, email))
      .limit(1);
    if (existing) return back("That email already has a closet.");

    const id = nanoid(12);
    await db.insert(t.accounts).values({
      id,
      name,
      email,
      passwordHash: await hashPassword(password),
      trains: 1,
      createdAt: Math.floor(Date.now() / 1000),
    });

    const token = await createSession(id, req.headers.get("user-agent") ?? undefined);
    // Straight to the camera: an empty closet is not a screen worth landing on.
    const res = seeOther("/add");
    res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(req));
    return res;
  } catch (err) {
    /*
     * The unique index on email is the real guard, not the SELECT above: two
     * simultaneous signups both see no row and both insert. One of them lands
     * here, and it deserves a sentence about the address rather than a 500.
     */
    if (err instanceof Error && /UNIQUE|constraint/i.test(err.message)) {
      return back("That email already has a closet.");
    }
    return handleError(err);
  }
}
