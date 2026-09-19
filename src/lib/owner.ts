import { currentAccount } from "@/lib/accounts";
import { NotFoundError } from "@/lib/errors";

/**
 * Is this request the owner — the one account allowed to see the console?
 *
 * "You need a way to be able to get in and at least find who the accounts
 * are. Like, we have no manage back-end management platform? That's insane."
 * He had mistyped the primary user's address and there was no way to read it back.
 *
 * THE OWNER IS NAMED OUTSIDE THE DATABASE, ON PURPOSE. `CLOTHER_OWNER_ACCOUNT`
 * already identifies his closet for `bootstrapOwner`, and reusing it means
 * admin is not a column, not a flag, and not grantable. There is no row anyone
 * can write — through a signup, a profile update, a SQL injection, a restored
 * backup — that makes an account an admin. Changing who the owner is takes
 * Railway access, which is already the strongest credential in this system.
 *
 * FAILS CLOSED. Unset means NOBODY is the owner and the console does not
 * exist, which is the same shape as `signupOpen()` and for the same reason: a
 * missing secret must never be the same thing as no gate. That matters most in
 * development and in tests, where the variable is absent and an open console
 * would be indistinguishable from a working one.
 *
 * THE COUPLING IS REAL AND WORTH STATING: `CLOTHER_OWNER_ACCOUNT` now has a
 * second job. It was on the list of dead variables to delete once the owner
 * had a password. Deleting it now silently removes the console instead.
 */
export function ownerAccountId(): string | null {
  return process.env.CLOTHER_OWNER_ACCOUNT?.trim() || null;
}

/**
 * The signed-in owner, or null — for anyone else, and for nobody at all.
 *
 * MATCHED ON THE ID ALONE, never the email, and that is deliberate even
 * though the id is the harder thing to know. `accounts.email` is a column a
 * person can change about themselves; the moment the owner is "whoever holds
 * this address", somebody who claims an address the owner has moved away from
 * becomes the owner. The id cannot be changed by anybody, which is the whole
 * property this file exists to have.
 *
 * The cost is that the id has to be discoverable, and it was not: `/admin`
 * 404'd for the owner because the variable named a different account, and
 * nothing in the app could tell him which. Hence the line below and the id
 * now printed on `/account`.
 */
export async function currentOwner() {
  const owner = ownerAccountId();
  const user = await currentAccount();
  if (!owner) return null;
  if (user && user.accountId === owner) return user;

  /*
   * Says WHO was refused, which is the one fact needed to fix a
   * misconfiguration and is otherwise unobtainable: the console is the only
   * screen that prints account ids, and it is the screen being refused.
   * `console.warn`, so it reaches Railway's stream. The id, never the email —
   * the same rule `/api/log` follows.
   *
   * Only for somebody who IS signed in: a signed-out request is the ordinary
   * case and would bury the useful line under noise.
   */
  if (user) {
    console.warn(
      `[owner] refused account "${user.accountId}" — CLOTHER_OWNER_ACCOUNT names a different one`,
    );
  }
  return null;
}

/**
 * 404 FOR EVERYONE ELSE, NEVER 403.
 *
 * The same reasoning `/api/images/[id]` uses: a 403 confirms the thing is
 * there. A signed-in stranger poking at `/admin` learns nothing from a page
 * that does not exist, while "forbidden" tells them the console is real, worth
 * attacking, and that they are one account away from it.
 *
 * Thrown rather than returned so a handler that forgets to check still cannot
 * proceed — the same shape as `currentAccountId()`, where isolation is a
 * property of the path rather than a checklist.
 */
export async function requireOwner() {
  const owner = await currentOwner();
  if (!owner) throw new NotFoundError("Not found");
  return owner;
}
