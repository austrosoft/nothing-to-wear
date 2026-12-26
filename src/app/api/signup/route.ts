import { z } from "zod";
import { NextResponse } from "next/server";
import { nanoid } from "nanoid";
import { count, eq } from "drizzle-orm";
import { noteSignup } from "@/lib/alerts";
import { createSession, hashPassword, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { handleError } from "@/lib/api";
import { outOfAttempts, tooManyAttempts } from "@/lib/rate-limit";
import { guesserKey, inviteMatches, signupOpen } from "@/lib/invite";
import { STYLE_FOR } from "@/lib/profile";
import { isUniqueConstraintError } from "@/lib/errors";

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
  /**
   * One shared code, no per-invite tracking — his call, deliberately simple.
   * Validated here only for shape; whether it is RIGHT is checked against the
   * environment, not against anything in this file.
   */
  /**
   * REQUIRED, and asked here rather than later because it changes every
   * suggestion from the first request — asking afterwards means the first
   * answers were wrong. No default and no third value: menswear and
   * womenswear are different design vocabularies, and a stylist that hedges
   * gives worse advice to everyone.
   */
  styleFor: z.enum(STYLE_FOR, { message: "Pick menswear or womenswear" }),
});

function seeOther(location: string): NextResponse {
  // Relative, for the reason written out in the login route.
  return new NextResponse(null, { status: 303, headers: { Location: location } });
}

const INVITE_EVERYONE = "invite:everyone";
const INVITE_EVERYONE_LIMIT = 50;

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
    // No code configured means signup is off, not open. See lib/invite.ts.
    if (!signupOpen()) return back("Signups are closed right now.");

    const form = await req.formData();

    /*
     * THE CODE IS CHECKED BEFORE ANYTHING ELSE IS EVEN VALIDATED, and the
     * ordering is the whole security of it.
     *
     * Read straight off the form rather than out of the parsed object, so the
     * gate cannot be skipped by a body that fails some unrelated field —
     * which is exactly what happened the day `styleFor` became required: every
     * request without it got "Pick menswear or womenswear" and never reached
     * the invite check at all. A gate that a malformed request walks past is
     * not a gate.
     *
     * RATE-LIMITED BY IP. The limiter below is keyed on the email, so an
     * attacker varying the email gets a fresh bucket on every request — it
     * does not constrain code guessing at all, and a four-digit code falls to
     * a trivial script in minutes. Keyed on the address doing the guessing,
     * ten tries per fifteen minutes puts exhausting the space out of reach,
     * which is what turns four digits from decoration into a gate.
     *
     * Only a WRONG code spends an attempt, so nobody who has the code is ever
     * told to come back later.
     */
    const invite = String(form.get("invite") ?? "").trim();
    const guesser = guesserKey(req);
    if (outOfAttempts(guesser)) return back("Too many attempts. Try later.");
    /*
     * sec-01: and a ceiling on wrong codes from EVERYONE. The per-address
     * bucket only slows one machine; a script spread over many addresses got
     * ten guesses per address per fifteen minutes, and a four-digit space
     * falls to a few hundred addresses in an hour. Fifty wrong codes an hour
     * across the whole internet puts it at days. The cost is that during an
     * attack somebody holding the right code is turned away too — checked
     * BEFORE the code, so a real invitee waits out the hour like everyone
     * else. Worth it: nobody legitimate gets a code wrong fifty times.
     */
    if (outOfAttempts(INVITE_EVERYONE, { limit: INVITE_EVERYONE_LIMIT })) {
      return back("Too many attempts. Try later.");
    }
    if (!invite) return back("You need an invite code");
    if (!inviteMatches(invite)) {
      tooManyAttempts(guesser);
      tooManyAttempts(INVITE_EVERYONE, { limit: INVITE_EVERYONE_LIMIT, windowMs: 60 * 60 * 1000 });
      // Plainly, not coyly. The code is shared, so there is nothing to protect
      // by being vague, and a vague error costs the primary user a support call when
      // she mistypes it.
      return back("That invite code is not right.");
    }

    const parsed = SignupInput.safeParse({
      name: form.get("name"),
      email: form.get("email"),
      password: form.get("password"),
      styleFor: form.get("styleFor"),
    });
    if (!parsed.success) return back(parsed.error.issues[0]?.message ?? "Check those details");

    const { name, email, password, styleFor } = parsed.data;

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
      styleFor,
      // Nothing reads this since alpha-13 f (one stylist for everyone); it is
      // written only so the column says what every account actually gets.
      // No version.switch row: the switch's history ended at that ship.
      stylistVersion: "alpha",
      // The new Outfits view, where suitcases live, is on for everyone (031).
      outfitsBeta: 1,
      createdAt: Math.floor(Date.now() / 1000),
    });

    // sec-01: a phone buzz for every new closet, so a signup he did not
    // expect is something he hears about, not something he finds.
    void db
      .select({ n: count() })
      .from(t.accounts)
      .then(([row]) => noteSignup(row?.n ?? 0))
      .catch(() => {});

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
     *
     * THIS USED TO BE A REGEX ON `err.message` AND IT NEVER MATCHED. Drizzle
     * wraps the driver error, so the message reads "Failed query: insert into
     * accounts..." with the word UNIQUE nowhere in it — the sentence below was
     * unreachable and a simultaneous signup got a generic failure instead.
     * Found by a test of the account-details route, which has the same shape.
     * `isUniqueConstraintError` walks the cause chain, where the code lives.
     */
    if (isUniqueConstraintError(err)) {
      return back("That email already has a closet.");
    }
    return handleError(err);
  }
}
