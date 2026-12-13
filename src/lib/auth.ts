import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { eq, lt } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { SESSION_DAYS } from "@/lib/session-cookie";

const scrypt = promisify(scryptCb) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
) => Promise<Buffer>;

/**
 * Passwords and sessions.
 *
 * This replaced a single shared password in an environment variable. That was
 * the right shape for one household and became dangerous the moment other
 * people could sign in: `configuredPassword()` used to FAIL OPEN — no variable
 * meant no gate — on the reasoning that a deployment whose env went missing
 * should not lock its owner out of his own closet. With strangers in the
 * database, the same missing variable would open everyone's wardrobe to the
 * internet. There is no equivalent failure mode here: no session, no data.
 */

/*
 * Re-exported rather than declared here: middleware cannot import this file at
 * all (node:crypto is not available on the Edge runtime), so the name lives in
 * a module with no imports. See session-cookie.ts.
 */
export { SESSION_COOKIE, SESSION_DAYS } from "@/lib/session-cookie";

/* ------------------------------------------------------------------ *
 * Passwords
 * ------------------------------------------------------------------ */

/*
 * scrypt, from node:crypto, at the parameters Node's own docs suggest for
 * interactive logins.
 *
 * Not bcrypt, which is a dependency for something the standard library already
 * does. Not SHA-256, which is the mistake this file exists to avoid: a fast
 * digest is fast for the attacker too, and a leaked table of SHA-256 passwords
 * is a leaked table of passwords. scrypt is deliberately slow AND memory-hard,
 * so a GPU farm buys much less than it does against bcrypt.
 *
 * N is stored per hash rather than assumed, so raising it later re-hashes on
 * next login instead of locking everybody out.
 */
const SCRYPT_N = 16384;

/**
 * What a new password must be — one rule for every place one is set
 * (`/api/password` and the reset link), so the two cannot drift. Signup's
 * form says the same: "At least 8 characters. Nothing else required."
 */
export const NewPassword = z.string().min(8, "At least 8 characters").max(200);
const SCRYPT_KEYLEN = 64;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const key = await scrypt(password, salt, SCRYPT_KEYLEN);
  return `scrypt$${SCRYPT_N}$${salt}$${key.toString("hex")}`;
}

/**
 * A real scrypt hash of a random password, made once per process: login
 * verifies against it when no account matched, so "no such address" and
 * "wrong password" take the same time (sec-01). It can never match, because
 * nobody knows the password, and it is never stored.
 */
let decoy: Promise<string> | null = null;
export function decoyHash(): Promise<string> {
  decoy ??= hashPassword(randomBytes(24).toString("base64url"));
  return decoy;
}

/**
 * Whether a password matches a stored hash.
 *
 * Returns false rather than throwing on a malformed or null hash: an account
 * with no credential — 'main' and 'test' before the seed script runs — is one
 * nobody can sign in to, which is a state, not an error.
 */
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const [scheme, n, salt, expected] = stored.split("$");
  if (scheme !== "scrypt" || !n || !salt || !expected) return false;

  const key = await scrypt(password, salt, expected.length / 2);
  const a = Buffer.from(expected, "hex");
  // timingSafeEqual throws on a length mismatch, which would itself leak.
  return a.length === key.length && timingSafeEqual(a, key);
}

/* ------------------------------------------------------------------ *
 * Sessions
 * ------------------------------------------------------------------ */

/**
 * The database stores a HASH of the token, never the token.
 *
 * Same reasoning as the password: a stolen database must not be a stolen set of
 * live logins. SHA-256 is right here where it was wrong above — the token is
 * 256 bits of randomness, so there is no dictionary to run against it and
 * nothing to gain from making the comparison slow.
 */
async function tokenHash(token: string): Promise<string> {
  const bytes = new TextEncoder().encode(`clother.session.v1:${token}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Buffer.from(digest).toString("hex");
}

export interface SessionUser {
  accountId: string;
  name: string;
  email: string | null;
  trains: boolean;
  /** Whether the stylist may read this closet's recent wear notes. */
  wearNotes: boolean;
}

/** Mints a session and returns the cookie value. Caller sets the cookie. */
export async function createSession(accountId: string, userAgent?: string): Promise<string> {
  const db = await getDb();
  const token = randomBytes(32).toString("base64url");
  const now = Math.floor(Date.now() / 1000);

  await db.insert(t.sessions).values({
    tokenHash: await tokenHash(token),
    accountId,
    createdAt: now,
    expiresAt: now + SESSION_DAYS * 86400,
    userAgent: userAgent?.slice(0, 200) ?? null,
  });

  // Opportunistic, and cheap because sessions_expiry_idx exists. A sweep that
  // needs a cron is a sweep that stops running.
  await db.delete(t.sessions).where(lt(t.sessions.expiresAt, now));

  return token;
}

/**
 * Who this token belongs to, or null.
 *
 * The single place a request's identity is decided. An expired row is deleted
 * on the way past rather than merely ignored, so a stale session does not sit
 * in the table until something else happens to sweep it.
 */
export async function sessionUser(token: string | undefined): Promise<SessionUser | null> {
  if (!token) return null;
  const db = await getDb();
  const hash = await tokenHash(token);

  const [row] = await db
    .select({
      accountId: t.accounts.id,
      name: t.accounts.name,
      email: t.accounts.email,
      trains: t.accounts.trains,
      wearNotes: t.accounts.wearNotes,
      expiresAt: t.sessions.expiresAt,
    })
    .from(t.sessions)
    .innerJoin(t.accounts, eq(t.accounts.id, t.sessions.accountId))
    .where(eq(t.sessions.tokenHash, hash))
    .limit(1);

  if (!row) return null;
  if (row.expiresAt <= Math.floor(Date.now() / 1000)) {
    await db.delete(t.sessions).where(eq(t.sessions.tokenHash, hash));
    return null;
  }

  return {
    accountId: row.accountId,
    name: row.name,
    email: row.email,
    trains: row.trains === 1,
    wearNotes: row.wearNotes === 1,
  };
}

/** Signing out one browser. */
export async function destroySession(token: string | undefined): Promise<void> {
  if (!token) return;
  const db = await getDb();
  await db.delete(t.sessions).where(eq(t.sessions.tokenHash, await tokenHash(token)));
}

/**
 * The cookie options every place that sets this cookie must agree on.
 *
 * `secure` comes from the FORWARDED PROTOCOL, not from NODE_ENV, and that is a
 * scar rather than a preference: Railway terminates TLS, so the app itself sees
 * plain http and NODE_ENV=production would mark the cookie secure on a LAN test
 * from the phone — where the connection really is http, so the browser would
 * discard it and the login would silently never stick.
 */
export function sessionCookieOptions(req: Request) {
  return {
    httpOnly: true,
    // `lax` rather than `strict`: following a link into the app should not land
    // on the login screen for someone who is already signed in.
    sameSite: "lax" as const,
    secure: req.headers.get("x-forwarded-proto") === "https",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  };
}
