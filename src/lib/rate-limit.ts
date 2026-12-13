/**
 * A token bucket for the two endpoints where guessing pays: login and signup.
 *
 * IN PROCESS, AND THAT IS A LIMITATION WORTH STATING RATHER THAN HIDING. This
 * deployment is a single container, so a counter in memory sees every request
 * and the protection is real. The moment it runs on two instances, each sees
 * half the attempts and the limit silently doubles — and a rate limit that
 * quietly stops limiting is worse than none, because nobody looks at it again.
 * If this ever scales out, it needs a shared store and this comment is the
 * marker for it.
 *
 * It also resets on deploy, which is fine: deploys are not something an
 * attacker can trigger.
 */
const ATTEMPTS = new Map<string, { count: number; resetAt: number }>();

const WINDOW_MS = 15 * 60 * 1000;
const LIMIT = 10;

/**
 * `limit` and `windowMs` are overridable because not every bucket is a login.
 * Ten tries per fifteen minutes is right for guessing a password or an invite
 * code, and absurd for client diagnostics, which fire several entries per
 * photo. One map, two shapes of budget.
 */
export function tooManyAttempts(
  key: string,
  options: { limit?: number; windowMs?: number } = {},
): boolean {
  const limit = options.limit ?? LIMIT;
  const window = options.windowMs ?? WINDOW_MS;
  const now = Date.now();
  const entry = ATTEMPTS.get(key);

  if (!entry || entry.resetAt <= now) {
    ATTEMPTS.set(key, { count: 1, resetAt: now + window });
    // Keep the map from growing without bound on a long-lived process.
    if (ATTEMPTS.size > 5000) {
      for (const [k, v] of ATTEMPTS) if (v.resetAt <= now) ATTEMPTS.delete(k);
    }
    return false;
  }

  entry.count += 1;
  return entry.count > limit;
}

/**
 * Is this key already out of attempts? Reads, never counts.
 *
 * `tooManyAttempts` increments, which makes it the wrong tool for a check that
 * runs on every request: using it as the gate would charge an honest signup an
 * attempt for succeeding. So the invite check reads with this and only counts
 * a WRONG code — ten guesses per window, spent only by people guessing.
 */
export function outOfAttempts(key: string, options: { limit?: number } = {}): boolean {
  const entry = ATTEMPTS.get(key);
  if (!entry || entry.resetAt <= Date.now()) return false;
  return entry.count >= (options.limit ?? LIMIT);
}
