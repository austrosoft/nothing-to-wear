/**
 * A ceiling on how many model calls one account can start in an hour.
 *
 * The invite code stops a stranger getting a closet. Nothing stopped an
 * account that already exists from spending the owner's Anthropic credits as
 * fast as it can issue requests — `/api/capture`, `/api/analyze` and
 * `/api/style` had no limit of any kind, while the four credential routes were
 * correctly guarded. That is the open-signup problem one door further in, and
 * it matters now because the app is being handed to people he has not met.
 *
 * TWO BUDGETS, NEVER ONE. Cataloguing a wardrobe is the heaviest legitimate
 * use of this app — dozens of garments in an afternoon, one read each — and a
 * single shared bucket would mean an upload session silently disabling the
 * stylist for the rest of the hour. The two activities have nothing to do with
 * each other and a person doing one must not be told off for the other.
 *
 * THE NUMBERS ARE CHOSEN SO A REAL SESSION NEVER MEETS THEM. A limit that
 * fires on him is worse than no limit: it turns a working app into a broken
 * one, for a threat that has not happened. Today's upload was seventeen
 * garments in an afternoon; `LABEL_LIMIT` is 240 an hour, roughly one every
 * fifteen seconds sustained for an hour, which no thumb does and every script
 * does. The stylist's 60 an hour is one a minute without pause.
 *
 * Per ACCOUNT, not per IP: the closet is the thing that spends, everything
 * here is behind a session, and an account is the unit that can be told to
 * stop. `rate-limit.ts` owns the bucket and its own caveat comes with it —
 * in-process, real on one container, silently doubled on two. One replica
 * today.
 */
import { tooManyAttempts } from "@/lib/rate-limit";
import { AppError } from "@/lib/errors";
import { noteBudgetSpent } from "@/lib/alerts";

const HOUR_MS = 60 * 60 * 1000;

/**
 * What the call is for. Each has its own bucket, so one cannot exhaust the
 * other.
 */
export type ModelBudget = "label" | "stylist";

const LIMITS: Record<ModelBudget, { limit: number; says: string }> = {
  label: {
    limit: 240,
    says: "That is a lot of photos in one hour. Labelling pauses for a bit — your garments are all saved, and you can still name them yourself.",
  },
  stylist: {
    limit: 60,
    says: "The stylist has answered a lot of questions this hour. Give it a few minutes.",
  },
};

/**
 * A refusal that SAYS what it is.
 *
 * 429 rather than 503: the difference between "come back in a minute" and
 * "something is broken" is the whole message, and a stylist that silently
 * stops working is a bug report rather than a limit. The photo path says the
 * garments are safe in the same breath, because the alarming reading of
 * "labelling paused" is that the photos went with it.
 */
export class BudgetSpentError extends AppError {
  constructor(budget: ModelBudget, detail?: string) {
    super(LIMITS[budget].says, 429, detail);
  }
}

/**
 * Charge one model call to this account, or throw.
 *
 * Counts REQUESTS, not upstream calls: "try another" can retry inside one
 * request when the model returns a combination already shown. A person issues
 * requests, so that is the thing to bound — and the retry ceiling is small and
 * already fixed.
 */
export function spendModelCall(accountId: string, budget: ModelBudget): void {
  const { limit } = LIMITS[budget];
  if (
    tooManyAttempts(`ai:${budget}:${accountId}`, { limit, windowMs: HOUR_MS })
  ) {
    throw new BudgetSpentError(
      budget,
      `${budget} budget of ${limit}/hour spent`,
    );
  }
}

/** For the tests, which would otherwise have to issue 240 real requests. */
export const MODEL_BUDGETS = LIMITS;

/**
 * Charge one model call, and say whether it went through, for the one caller
 * that must not throw.
 *
 * `/api/capture` creates the garment first and hands the reading to a job, so
 * a spent budget there is a reason to skip the READ, never to refuse the
 * PHOTO. Same counter, same bucket — this differs only in what it does when
 * the answer is no, which is the caller's decision rather than the budget's.
 */
export function withinBudget(accountId: string, budget: ModelBudget): boolean {
  try {
    spendModelCall(accountId, budget);
    return true;
  } catch {
    // Labels stop without anything being "broken", which is exactly the kind
    // of stop nobody notices. Throttled to one per hour in lib/alerts.ts.
    if (budget === "label") void noteBudgetSpent();
    return false;
  }
}
