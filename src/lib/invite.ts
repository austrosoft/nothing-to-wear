import { timingSafeEqual } from "node:crypto";

/**
 * The invite code on signup.
 *
 * Signup was open to anyone who reached the URL, which means a stranger gets a
 * closet and spends his Anthropic credits. His call: "let's gate the sign up.
 * I imagine no one's going to find it, but during sign up, say... invite code
 * is required, and we'll just have one invite code." One shared code, no
 * per-invite tracking, deliberately simple.
 *
 * The code lives in CLOTHER_INVITE_CODE and never in the source. Private repo
 * or not, the standing rule is that secrets stay out of git history, and this
 * way the code can be changed without a deploy of new code.
 */
const ENV = "CLOTHER_INVITE_CODE";

export function inviteCode(): string | null {
  const value = process.env[ENV]?.trim();
  return value ? value : null;
}

/**
 * FAILS CLOSED. No variable set means signup is disabled, not open.
 *
 * `auth.ts` explains at length why the old `configuredPassword()` failing open
 * was lethal once strangers could be in the database. This is the same shape
 * and gets the same answer: a missing secret must never be the same thing as
 * no gate.
 */
export function signupOpen(): boolean {
  return inviteCode() !== null;
}

/**
 * Constant-time, and the length is compared first because `timingSafeEqual`
 * throws on a length mismatch.
 *
 * Timing is not the threat here — a four-digit code falls to guessing long
 * before it falls to a timing side channel, which is what the IP rate limit in
 * the signup route is actually for. This is cheap and correct, so there is no
 * reason to do the sloppy thing.
 */
export function inviteMatches(supplied: string): boolean {
  const expected = inviteCode();
  if (!expected) return false;

  const a = Buffer.from(supplied.trim());
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Who is guessing, for the rate limit — the RIGHTMOST x-forwarded-for entry.
 *
 * This is the whole difference between a gate and decoration. `x-forwarded-for`
 * is a header the client controls: anything it sends is prepended to what the
 * proxy adds, so the LEFTMOST value is whatever an attacker wants it to be and
 * keying on it hands them a fresh bucket per request. Behind exactly one
 * trusted proxy — which is what Railway is — the rightmost entry is the one
 * that proxy wrote, and it is the only one worth trusting.
 *
 * With no header at all (local, LAN) every request shares one bucket. That is
 * correct rather than unfortunate: there is no way to tell those callers apart,
 * and the safe reading of "I cannot tell" is "count them together".
 */
export function guesserKey(req: Request): string {
  return `invite:${clientAddress(req)}`;
}

/** The rightmost x-forwarded-for entry, or "local" — see `guesserKey`. */
export function clientAddress(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  const hops = forwarded?.split(",").map((part) => part.trim()).filter(Boolean) ?? [];
  return hops.at(-1) ?? "local";
}
