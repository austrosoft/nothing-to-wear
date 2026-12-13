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
import { noteBudgetSpent, noteDailyCap } from "@/lib/alerts";
import { getDb, sqlClient } from "@/lib/db";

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

/* ------------------------------------------------------------------ *
 * The DAILY ceiling (sec-01), on top of the hourly one above.
 *
 * The hourly bucket stops a burst; it does not stop a patient script, and
 * 240 label reads an hour is about $10 an hour for as long as nobody notices.
 * The balance is PREPAID with no auto-reload, so the failure is not a big
 * bill — it is the credit hitting zero and the app breaking for her.
 *
 * The numbers are his (13 Dec): far above anything a real person does, so
 * reaching one means "something is wrong", not "she had a busy day". Her
 * busiest label day was the ~160-garment onboarding; her busiest stylist day
 * in the last month was 13. Labels 500 a closet, stylist 80; and a ceiling
 * across EVERY account, because new accounts each bring their own budget.
 *
 * COUNTED FROM `model_calls`, not from memory. The in-process buckets forget
 * everything on a deploy, and a cap that resets every deploy on a project
 * that deploys several times a day is not a daily cap. The rows are written
 * after each call, so a burst of concurrent requests can overshoot by the
 * handful in flight — fine for a ceiling set at several times real use.
 * UTC days, the same as the try-on caps and /admin's "Today".
 * ------------------------------------------------------------------ */

const DAILY: Record<ModelBudget, { account: number; everyone: number; features: string[] }> = {
  label: { account: 500, everyone: 800, features: ["label", "label_retry"] },
  stylist: {
    account: 80,
    everyone: 300,
    features: ["style_alpha", "style_restyle", "outfit_redescribe", "style_quick", "style_deep"],
  },
};

export const DAILY_CAPS = DAILY;

/** Plain words, and who to ask. A real person never sees this. */
const DAILY_SAYS = "You've gone past today's limit. Please contact support.";

export class DailyCapError extends AppError {
  constructor(detail: string) {
    super(DAILY_SAYS, 429, detail);
  }
}

function utcMidnight(): number {
  const d = new Date();
  return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 1000);
}

/** Today's calls for this budget: this account's and everyone's. */
export async function usedToday(
  accountId: string,
  budget: ModelBudget,
): Promise<{ mine: number; everyone: number }> {
  await getDb();
  const { features } = DAILY[budget];
  const r = await sqlClient.execute({
    sql: `SELECT count(*) AS everyone,
                 coalesce(sum(CASE WHEN account_id = ? THEN 1 ELSE 0 END), 0) AS mine
            FROM model_calls
           WHERE created_at >= ? AND feature IN (${features.map(() => "?").join(",")})`,
    args: [accountId, utcMidnight(), ...features],
  });
  return { mine: Number(r.rows[0]?.mine ?? 0), everyone: Number(r.rows[0]?.everyone ?? 0) };
}

/**
 * Throws `DailyCapError` when today's ceiling is reached, for this closet or
 * for everyone. Tells him once a day per cap: if this fires, nobody knows
 * where the traffic is coming from, and that is worth a phone buzz.
 */
export async function checkDailyCap(accountId: string, budget: ModelBudget): Promise<void> {
  const { mine, everyone } = await usedToday(accountId, budget);
  const cap = DAILY[budget];
  const which = everyone >= cap.everyone ? "everyone" : mine >= cap.account ? "account" : null;
  if (!which) return;
  void noteDailyCap(budget, which, accountId);
  throw new DailyCapError(
    `${budget} daily cap (${which}) reached: ${which === "everyone" ? everyone : mine}`,
  );
}

/** Daily ceiling, then the hourly one: the call every paid route makes. */
export async function spendToday(accountId: string, budget: ModelBudget): Promise<void> {
  try {
    await checkDailyCap(accountId, budget);
  } catch (err) {
    if (err instanceof DailyCapError) throw err;
    console.warn("[budget] daily count failed:", err instanceof Error ? err.message : err);
  }
  spendModelCall(accountId, budget);
}

/** `withinBudget`, with the daily ceiling: for the callers that must not throw. */
export async function withinBudgetToday(accountId: string, budget: ModelBudget): Promise<boolean> {
  try {
    await checkDailyCap(accountId, budget);
  } catch (err) {
    if (err instanceof DailyCapError) return false;
    // The ceiling is a guard, not a dependency: a failed count must not stop
    // her labels. The hourly bucket still applies.
    console.warn("[budget] daily count failed:", err instanceof Error ? err.message : err);
  }
  return withinBudget(accountId, budget);
}
