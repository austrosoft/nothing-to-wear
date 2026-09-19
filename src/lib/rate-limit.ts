/**
 * A token bucket for the two endpoints where guessing pays: login and signup.
 *
 * IN PROCESS, AND THAT IS A LIMITATION WORTH STATING RATHER THAN HIDING. This
 * deployment is a single container, so a counter in memory sees every request
 * and the protection is real. The moment it runs on two instances, each sees
 * half the attempts and the limit silently doubles — and a rate limit that
 * quietly stops limiting is worse than none, because nobody looks at it again.
 * If Clother ever scales out, this needs a shared store and this comment is the
 * marker for it.
 *
 * It also resets on deploy, which is fine: deploys are not something an
 * attacker can trigger.
 */
const ATTEMPTS = new Map<string, { count: number; resetAt: number }>();

const WINDOW_MS = 15 * 60 * 1000;
const LIMIT = 10;

export function tooManyAttempts(key: string): boolean {
  const now = Date.now();
  const entry = ATTEMPTS.get(key);

  if (!entry || entry.resetAt <= now) {
    ATTEMPTS.set(key, { count: 1, resetAt: now + WINDOW_MS });
    // Keep the map from growing without bound on a long-lived process.
    if (ATTEMPTS.size > 5000) {
      for (const [k, v] of ATTEMPTS) if (v.resetAt <= now) ATTEMPTS.delete(k);
    }
    return false;
  }

  entry.count += 1;
  return entry.count > LIMIT;
}
