/**
 * The shared-password gate for the public deployment.
 *
 * Clother has no accounts and does not want any: there is exactly one person
 * with a wardrobe in it. What this stops is the app being open to anyone who
 * has the Railway hostname — in particular `POST /api/analyze`, which spends
 * real Anthropic credits on whoever calls it.
 *
 * It is NOT a resolution of the AGPL question in LICENSING.md. Putting the app
 * behind a login for anyone but its owner is itself listed there as a trigger.
 * This is a lock on the door, not a licence.
 */

/** The cookie the browser keeps once the password has been accepted. */
export const AUTH_COOKIE = "clother_key";

/**
 * The cookie holds a hash of the password, never the password. That way a
 * stolen cookie cannot be read back into the password the owner typed, and the
 * comparison is a fixed-length string either way.
 *
 * Web Crypto rather than `node:crypto` because this has to run in middleware,
 * which is the Edge runtime and has no Node built-ins.
 */
export async function passwordToken(password: string): Promise<string> {
  const bytes = new TextEncoder().encode(`clother.v1:${password}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Length-independent comparison, so a wrong guess leaks nothing by timing. */
export function tokensMatch(a: string | undefined, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * No password configured means no gate. That is deliberate: `npm run dev` on a
 * laptop should not need one, and a deployment whose variable went missing
 * should fail open to its owner rather than lock them out of their own closet.
 * The choice to expose it is made by not setting CLOTHER_PASSWORD.
 */
export function configuredPassword(): string | undefined {
  const value = process.env.CLOTHER_PASSWORD?.trim();
  return value ? value : undefined;
}
