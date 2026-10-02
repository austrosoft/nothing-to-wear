import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { UnauthorizedError } from "@/lib/errors";
import { SESSION_COOKIE, sessionUser, type SessionUser } from "@/lib/auth";

/**
 * Who is asking, and therefore which closet they may see.
 *
 * THIS FILE USED TO FAIL OPEN AND NOW FAILS CLOSED, which is the single most
 * important change in the account port. It used to read a cookie naming one of
 * two hardcoded closets and fall back to `main` — the owner's — whenever the
 * cookie was missing, malformed or unrecognised. That was a preference, like a
 * filter that persists, and its own comment said so. With other people in the
 * database the same fallback becomes: an expired session shows a stranger the
 * owner's wardrobe.
 *
 * So there is no default account any more. No session, no data.
 */

/**
 * An account id, opaque.
 *
 * This was `"main" | "test"` — a literal union that the type system enforced
 * and `isAccountId()` validated a cookie against. With real signups the set is
 * whatever is in the table, so the guarantee moves from the compiler to the
 * session lookup: an id only ever comes from a session row, and a session row
 * only ever comes from a login.
 */
export type AccountId = string;

/** The current request's account, or null. Never throws. */
export async function currentAccount(): Promise<SessionUser | null> {
  try {
    const jar = await cookies();
    return await sessionUser(jar.get(SESSION_COOKIE)?.value);
  } catch {
    // Not in a request — a script, a background job, a build. See below.
    return null;
  }
}

/**
 * The closet this read belongs to, or a 401.
 *
 * Every repository function calls this, which is what makes isolation a
 * property of the data path rather than a checklist of routes to remember. A
 * handler that forgets to check the session still cannot read anybody's
 * clothes.
 */
export async function currentAccountId(): Promise<string> {
  let inRequest = true;
  try {
    const jar = await cookies();
    const user = await sessionUser(jar.get(SESSION_COOKIE)?.value);
    if (user) return user.accountId;
  } catch {
    /*
     * `cookies()` throws only when there is no request at all, which is exactly
     * how a script is told apart from a browser. That distinction is load
     * bearing: the environment fallback below must be available to
     * smoke/seed/backup and must NEVER be reachable from a signed-out request,
     * or CLOTHER_ACCOUNT becomes a way to read any closet by setting a variable
     * on the server.
     */
    inRequest = false;
  }

  if (inRequest) throw new UnauthorizedError();

  const fromEnv = process.env.CLOTHER_ACCOUNT?.trim();
  if (fromEnv) return fromEnv;
  throw new UnauthorizedError(
    "No account: set CLOTHER_ACCOUNT when running this outside a request.",
  );
}

/**
 * For pages rather than data: send a signed-out browser to the login screen.
 *
 * Middleware already redirects anyone with no cookie at all, so this catches
 * the narrower case of a cookie whose session has been revoked or has expired.
 */
export async function requireAccount(): Promise<SessionUser> {
  const user = await currentAccount();
  if (user) return user;
  // `redirect()` throws, so nothing after it runs; the import is dynamic so
  // that scripts importing this module do not pull in next/navigation.
  const { redirect } = await import("next/navigation");
  redirect("/login");
  // Unreachable: redirect() throws. TypeScript cannot see that through a
  // dynamic import, and a `never` return type on the import is worse noise.
  throw new UnauthorizedError();
}

/**
 * Whether the stylist may read this closet's recent wear notes back.
 *
 * Read from the row rather than from the session, so turning it off takes
 * effect on the next request instead of on the next login — a switch that
 * needs a sign-out to work is one people will believe is broken.
 *
 * Outside a request (a script, a benchmark) `currentAccountId()` resolves from
 * CLOTHER_ACCOUNT and this answers for that account, so a bench run of the
 * stylist gets the same prompt the app would build.
 */
export async function wearNotesEnabled(): Promise<boolean> {
  const accountId = await currentAccountId();
  const db = await getDb();
  const [row] = await db
    .select({ wearNotes: t.accounts.wearNotes })
    .from(t.accounts)
    .where(eq(t.accounts.id, accountId))
    .limit(1);
  // A missing row cannot happen through a session, and defaulting it to ON
  // would be the one direction that leaks: no row, no consent.
  return row?.wearNotes === 1;
}

/**
 * Whether this account has the outfits beta switched on (migration 024).
 * Read from the row on every request, like `wearNotesEnabled`, so a flip takes
 * effect on the next tap. A missing row reads OFF: the classic page is the one
 * that cannot surprise anybody.
 */
export async function outfitsBetaEnabled(): Promise<boolean> {
  const accountId = await currentAccountId();
  const db = await getDb();
  const [row] = await db
    .select({ on: t.accounts.outfitsBeta })
    .from(t.accounts)
    .where(eq(t.accounts.id, accountId))
    .limit(1);
  return row?.on === 1;
}

export async function setOutfitsBeta(on: boolean): Promise<void> {
  const accountId = await currentAccountId();
  const db = await getDb();
  await db
    .update(t.accounts)
    .set({ outfitsBeta: on ? 1 : 0 })
    .where(eq(t.accounts.id, accountId));
}
