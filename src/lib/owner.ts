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

/** The signed-in owner, or null — for anyone else, and for nobody at all. */
export async function currentOwner() {
  const owner = ownerAccountId();
  if (!owner) return null;
  const user = await currentAccount();
  return user && user.accountId === owner ? user : null;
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
