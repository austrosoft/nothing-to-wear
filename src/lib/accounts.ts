import { cookies } from "next/headers";

/**
 * Separate closets in one deployment.
 *
 * This exists because a tester filled the owner's wardrobe with forty ZZ-TEST
 * garments, and that is not a one-off — any automated run against the real app
 * leaves its litter in the real closet. An account scopes what you see.
 *
 * It is deliberately NOT a user system. There is one person here, the password
 * gate in middleware still guards the whole app, and nothing below authenticates
 * anybody. Switching closets is a preference, like a filter that persists.
 * When real users with real credentials are wanted, that is a different feature
 * built on top of this, not a rename of it.
 */
export const ACCOUNTS = [
  { id: "main", name: "My closet" },
  { id: "test", name: "Test closet" },
] as const;

export type AccountId = (typeof ACCOUNTS)[number]["id"];

export const DEFAULT_ACCOUNT: AccountId = "main";
export const ACCOUNT_COOKIE = "clother_account";

export function isAccountId(value: string | undefined): value is AccountId {
  return !!value && ACCOUNTS.some((a) => a.id === value);
}

export function accountName(id: string): string {
  return ACCOUNTS.find((a) => a.id === id)?.name ?? id;
}

/**
 * The closet the current request is looking at.
 *
 * Read here rather than threaded through every repository call, because the
 * alternative is an extra argument on a dozen functions and a dozen call sites
 * that can each forget it — and a forgotten scope silently shows the wrong
 * closet rather than failing.
 *
 * `cookies()` only exists inside a request, so scripts (smoke, seed, backup)
 * fall back to CLOTHER_ACCOUNT, then to main. That fallback is why this is
 * async and tolerant rather than strict.
 */
export async function currentAccountId(): Promise<AccountId> {
  try {
    const jar = await cookies();
    const chosen = jar.get(ACCOUNT_COOKIE)?.value;
    if (isAccountId(chosen)) return chosen;
  } catch {
    // Not in a request — a script, a background job, a build.
  }
  const fromEnv = process.env.CLOTHER_ACCOUNT?.trim();
  return isAccountId(fromEnv) ? fromEnv : DEFAULT_ACCOUNT;
}
