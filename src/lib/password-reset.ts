import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, lt, or, isNotNull } from "drizzle-orm";
import { nanoid } from "nanoid";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { createSession, hashPassword, NewPassword } from "@/lib/auth";

/**
 * One-time password reset links (reset-01).
 *
 * The owner makes one from /admin and hands it over; whoever opens it sets a
 * new password and is signed in. No email: Railway blocks SMTP below Pro, and
 * the owner chose admin links over a mail provider for ~5 resets a year.
 *
 * THE TOKEN IS NEVER STORED, only its SHA-256 — the reasoning `auth.ts` gives
 * for session tokens. A fast digest is right here for the same reason it is
 * right there: 256 bits of randomness has no dictionary to run.
 *
 * Lookup is an indexed equality on the HASH, which is what makes it
 * timing-safe: an attacker controls the token, not its digest, so how long
 * the comparison takes says nothing about any stored value.
 */

/** One hour. Said on the admin screen as "Works once, for 1 hour." */
export const RESET_TTL_SECONDS = 60 * 60;

function hashToken(token: string): string {
  return createHash("sha256").update(`clother.reset.v1:${token}`).digest("hex");
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/**
 * Mints a link for an account and returns the RAW token — the only moment it
 * exists outside the browser that opens it.
 *
 * Every earlier unused link for that account dies first: the newest link is
 * the one somebody was just handed, and an older one still live in a chat
 * history is a second key nobody is thinking about.
 */
export async function createReset(accountId: string, by: "self" | "owner"): Promise<string> {
  const db = await getDb();
  const now = nowSeconds();
  const token = randomBytes(32).toString("base64url");

  await db
    .delete(t.passwordResets)
    .where(and(eq(t.passwordResets.accountId, accountId), isNull(t.passwordResets.usedAt)));
  // Opportunistic sweep, the auth.ts rule: a sweep that needs a cron stops running.
  await db
    .delete(t.passwordResets)
    .where(
      or(
        lt(t.passwordResets.expiresAt, now - 86400),
        and(isNotNull(t.passwordResets.usedAt), lt(t.passwordResets.usedAt, now - 86400)),
      ),
    );

  await db.insert(t.passwordResets).values({
    id: nanoid(12),
    accountId,
    tokenHash: hashToken(token),
    createdAt: now,
    expiresAt: now + RESET_TTL_SECONDS,
    usedAt: null,
    createdBy: by,
  });
  return token;
}

/** Whether a token is live (unexpired, unused). Reads only — for the /reset page. */
export async function resetIsLive(token: string | undefined | null): Promise<boolean> {
  if (!token || token.length > 200) return false;
  const db = await getDb();
  const [row] = await db
    .select({ id: t.passwordResets.id })
    .from(t.passwordResets)
    .where(
      and(
        eq(t.passwordResets.tokenHash, hashToken(token)),
        isNull(t.passwordResets.usedAt),
        gt(t.passwordResets.expiresAt, nowSeconds()),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export type ConsumeResult =
  | { ok: true; accountId: string; sessionToken: string }
  | { ok: false; reason: "password"; message: string }
  | { ok: false; reason: "expired" };

/**
 * Spends a link: sets the password and signs this browser in.
 *
 * THE PASSWORD IS VALIDATED BEFORE THE LINK IS SPENT. A too-short password is
 * a typo, and burning the only link over it would send her back to the owner.
 *
 * SINGLE USE IS ONE UPDATE, not a read then a write: `used_at` is set WHERE it
 * is still null and unexpired, and only the request that gets the row back
 * proceeds. Two taps racing cannot both set a password.
 *
 * EVERY SESSION FOR THE ACCOUNT DIES — the rule `/api/password` lives by. A
 * reset is what happens when access is in doubt, so whoever is still signed
 * in on the old password is precisely who should stop. Then this browser gets
 * a fresh session, because the person who just chose the password is here.
 */
export async function consumeReset(
  token: string,
  newPassword: string,
  userAgent?: string,
): Promise<ConsumeResult> {
  const parsed = NewPassword.safeParse(newPassword);
  if (!parsed.success) {
    return { ok: false, reason: "password", message: parsed.error.issues[0]?.message ?? "Check that password" };
  }
  if (!token || token.length > 200) return { ok: false, reason: "expired" };

  const db = await getDb();
  const now = nowSeconds();
  const [spent] = await db
    .update(t.passwordResets)
    .set({ usedAt: now })
    .where(
      and(
        eq(t.passwordResets.tokenHash, hashToken(token)),
        isNull(t.passwordResets.usedAt),
        gt(t.passwordResets.expiresAt, now),
      ),
    )
    .returning({ accountId: t.passwordResets.accountId });
  if (!spent) return { ok: false, reason: "expired" };

  await db
    .update(t.accounts)
    .set({ passwordHash: await hashPassword(parsed.data) })
    .where(eq(t.accounts.id, spent.accountId));
  await db.delete(t.sessions).where(eq(t.sessions.accountId, spent.accountId));

  const sessionToken = await createSession(spent.accountId, userAgent);
  return { ok: true, accountId: spent.accountId, sessionToken };
}

/**
 * Where the link points. `CLOTHER_PUBLIC_URL` if set, else Railway's own
 * `RAILWAY_PUBLIC_DOMAIN`, else the request's Host — the owner is signed in
 * and is the one reading it, so a forged Host only fools himself. Never
 * `req.url`: behind Railway's proxy that is `0.0.0.0:8080` (see the login
 * route).
 */
export function publicOrigin(req: Request): string {
  const configured = process.env.CLOTHER_PUBLIC_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const railway = process.env.RAILWAY_PUBLIC_DOMAIN?.trim();
  if (railway) return `https://${railway}`;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "localhost:3000";
  const proto = req.headers.get("x-forwarded-proto") ?? "http";
  return `${proto}://${host}`;
}
