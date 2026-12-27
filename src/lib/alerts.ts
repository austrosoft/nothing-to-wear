import { sqlClient, getDb } from "@/lib/db";
import { failureClass, type FailureClass } from "@/lib/ai/client";

/**
 * "Labels are failing" — told to Dominik, not discovered from a screenshot.
 *
 * "that'd be good, actually, if we had a labels are failing alert somehow, so
 * we know what's going on. I only found out when I ran out of budget." On
 * 28 Sep the credits ran out for fourteen minutes and he learned of it from
 * the primary user's closet, after twenty-one garments and her own edits on top.
 *
 * ONE CHANNEL: a plain-text POST to `CLOTHER_ALERT_URL`, which is ntfy.sh as-is
 * (`https://ntfy.sh/<secret topic>` — a phone push, no account) and swaps for
 * a Slack or Discord webhook without a code change. Unset, it logs and carries
 * on.
 *
 * NO WARDROBE DATA LEAVES IN IT. Cause, a count, a time. No garment names, no
 * photos, no emails, nothing from item_analyses, and no upstream error text —
 * a failure CLASS, never Anthropic's sentence.
 *
 * NEVER IN THE WAY. Sending is fire-and-forget with a short timeout, every path
 * swallows its own errors, and it is not tied to /api/health: running out of
 * credit must not fail a healthcheck and block the deploy that would fix it.
 *
 * THROTTLED IN THE DATABASE. At most one alert per cause per hour, plus one
 * recovery. The drain runs on every boot and every deploy is a boot, so a
 * throttle held in memory would re-send a live alert on each restart.
 */

type Cause = "billing" | "failing" | "budget";

const HOUR = 3600;
/** "3 in a row within 10 minutes", for any failure that is not billing. */
const STREAK = 3;
const STREAK_WINDOW_MS = 10 * 60_000;
const SEND_TIMEOUT_MS = 5_000;

const state = globalThis as unknown as {
  __clotherAlerts?: { streak: number[]; maybeOpen: boolean };
};
const mem = (state.__clotherAlerts ??= { streak: [], maybeOpen: true });

/** Garments still waiting for a label, across every closet. A count only. */
async function waiting(): Promise<number> {
  await getDb();
  const r = await sqlClient.execute(
    `SELECT count(*) AS n FROM items
      WHERE label_state IN ('pending','failed') OR name = 'New piece'`,
  );
  return Number(r.rows[0]?.n ?? 0);
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

async function send(cause: string, text: string): Promise<void> {
  const url = process.env.CLOTHER_ALERT_URL;
  if (!url) {
    console.log(`[alert] not sent (no CLOTHER_ALERT_URL): ${text}`);
    return;
  }
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "text/plain; charset=utf-8" },
      body: text,
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    console.log(`[alert] sent cause=${cause} status=${res.status}`);
  } catch (err) {
    // Logged and dropped. An alert that cannot be delivered must never become
    // a label that cannot be read.
    // The NAME only (sec-02): a fetch error can quote the URL, and the URL is
    // the secret ntfy topic.
    console.warn(`[alert] send failed cause=${cause}:`, err instanceof Error ? err.name : "error");
  }
}

/**
 * Opens (or re-arms) an alert for this cause, unless one was sent within the
 * hour. One statement, so two failures landing together cannot both send.
 */
async function fire(cause: Cause, detail: string | null, compose: (n: number) => string) {
  try {
    await getDb();
    const now = Math.floor(Date.now() / 1000);
    const r = await sqlClient.execute({
      sql: `INSERT INTO label_alerts (cause, sent_at, since, open, detail)
            VALUES (?, ?, ?, 1, ?)
            ON CONFLICT(cause) DO UPDATE SET
              sent_at = excluded.sent_at,
              since = CASE WHEN label_alerts.open = 1 THEN label_alerts.since ELSE excluded.since END,
              open = 1,
              detail = excluded.detail
            WHERE label_alerts.sent_at <= ?
            RETURNING cause`,
      args: [cause, now, now, detail, now - HOUR],
    });
    mem.maybeOpen = true;
    if (!r.rows.length) {
      console.log(`[alert] throttled cause=${cause}`);
      return;
    }
    await send(cause, compose(await waiting()));
  } catch (err) {
    console.warn(`[alert] failed cause=${cause}:`, err instanceof Error ? err.message : err);
  }
}

/** A read failed. Billing alerts at once; anything else after three in a row. */
export async function noteLabelFailure(err: unknown): Promise<void> {
  const kind: FailureClass = failureClass(err);
  if (kind === "billing") {
    await fire("billing", kind, (n) =>
      `Nothing to Wear: labels failing — out of Anthropic credit. ${plural(n, "garment")} waiting. Top up and they catch up on their own.`,
    );
    return;
  }
  const now = Date.now();
  mem.streak = [...mem.streak.filter((t) => now - t < STREAK_WINDOW_MS), now];
  if (mem.streak.length < STREAK) return;
  await fire("failing", kind, (n) =>
    `Nothing to Wear: labels failing — ${STREAK} reads in a row (${kind}). ${plural(n, "garment")} waiting. They retry on their own.`,
  );
}

/**
 * A read succeeded. Ends the streak, and if an alert is open, sends the ONE
 * recovery message — without it he cannot tell whether to act.
 */
export async function noteLabelSuccess(): Promise<void> {
  mem.streak = [];
  if (!mem.maybeOpen) return;
  try {
    await getDb();
    const closed = await sqlClient.execute(
      "UPDATE label_alerts SET open = 0 WHERE open = 1 RETURNING cause",
    );
    mem.maybeOpen = false;
    if (!closed.rows.length) return;
    const n = await waiting();
    await send(
      "recovery",
      n
        ? `Nothing to Wear: labels working again — ${plural(n, "garment")} catching up on their own.`
        : "Nothing to Wear: labels working again — nothing waiting.",
    );
  } catch (err) {
    console.warn("[alert] recovery failed:", err instanceof Error ? err.message : err);
  }
}

/** Her label budget is spent: nothing is broken, but labels have stopped. */
export async function noteBudgetSpent(): Promise<void> {
  await fire("budget", null, (n) =>
    `Nothing to Wear: labelling paused — the hourly label budget is spent. ${plural(n, "garment")} waiting; they are read when it resets.`,
  );
}

export interface LabelsStatus {
  failing: { cause: string; detail: string | null; since: number }[];
  waiting: number;
}

/** For /admin: working, or failing since when and why, and how many wait. */
export async function labelsStatus(): Promise<LabelsStatus> {
  await getDb();
  const r = await sqlClient.execute(
    "SELECT cause, detail, since FROM label_alerts WHERE open = 1 ORDER BY since",
  );
  return {
    failing: r.rows.map((row) => ({
      cause: String(row.cause),
      detail: row.detail === null ? null : String(row.detail),
      since: Number(row.since),
    })),
    waiting: await waiting(),
  };
}

/* ------------------------------------------------------------------ *
 * sec-01: alerts that are not about labels.
 *
 * "I'm just kind of always worried about some random shit happening." Each of
 * these says something happened that he would want to hear about within
 * minutes rather than find on /admin a week later. Same channel, same rules:
 * no wardrobe data, no email address, never in the way.
 *
 * They are written with `open = 0`, so `noteLabelSuccess` — which closes every
 * OPEN row and announces "labels working again" — never mistakes one for a
 * label outage, and /admin's "Failing since" never lists one. The cause
 * carries the UTC day, so each fires at most once a day and a restart or a
 * deploy cannot send it twice.
 * ------------------------------------------------------------------ */

const today = () => new Date().toISOString().slice(0, 10);

async function once(cause: string, text: string): Promise<void> {
  try {
    await getDb();
    const now = Math.floor(Date.now() / 1000);
    const r = await sqlClient.execute({
      sql: `INSERT INTO label_alerts (cause, sent_at, since, open, detail)
            VALUES (?, ?, ?, 0, NULL)
            ON CONFLICT(cause) DO NOTHING
            RETURNING cause`,
      args: [cause, now, now],
    });
    if (!r.rows.length) return;
    await send(cause, text);
  } catch (err) {
    console.warn(`[alert] failed cause=${cause}:`, err instanceof Error ? err.message : err);
  }
}

/** A daily ceiling in lib/ai/budget.ts was reached. Nobody real gets here. */
export async function noteDailyCap(
  budget: string,
  which: "account" | "everyone",
  accountId: string,
): Promise<void> {
  const whose = which === "everyone" ? "all accounts together" : `account ${accountId}`;
  await once(
    `cap:${budget}:${which === "everyone" ? "everyone" : accountId}:${today()}`,
    `Nothing to Wear: today's ${budget} limit was hit by ${whose}. Those AI calls stop until midnight UTC. Check /admin.`,
  );
}

/** Today's AI spend passed the line he set (CLOTHER_SPEND_ALERT_USD, default $2). */
export async function noteDailySpend(dollars: number, line: number): Promise<void> {
  await once(
    `spend:${today()}`,
    `Nothing to Wear: today's AI spend passed $${line} (now $${dollars.toFixed(2)}). Check /admin → Cost.`,
  );
}

/**
 * Somebody signed up. Not throttled: signup is invite-gated, so this is rare,
 * and a burst of them IS the thing worth being buzzed about. No name, no
 * address — a count is enough to say "that was not us".
 */
export async function noteSignup(accounts: number): Promise<void> {
  await send("signup", `Nothing to Wear: a new account signed up. ${accounts} accounts now.`);
}

/**
 * The primary Gemini key's credit is gone (lib/ai/gemini-keys.ts). The row is
 * also how the app remembers not to use it: `sent_at` moves on each daily
 * recheck, and only a NEW row is news.
 */
export async function noteGeminiPrimarySpent(cause: string): Promise<void> {
  try {
    await getDb();
    const now = Math.floor(Date.now() / 1000);
    const r = await sqlClient.execute({
      sql: `INSERT INTO label_alerts (cause, sent_at, since, open, detail)
            VALUES (?, ?, ?, 0, NULL)
            ON CONFLICT(cause) DO NOTHING
            RETURNING cause`,
      args: [cause, now, now],
    });
    if (!r.rows.length) {
      await sqlClient.execute({ sql: "UPDATE label_alerts SET sent_at = ? WHERE cause = ?", args: [now, cause] });
      return;
    }
    await send(
      "gemini-primary",
      "Nothing to Wear: the primary Gemini credit has run out. Try-on is back on the original key and labels are back on Claude. Nothing to fix.",
    );
  } catch (err) {
    console.warn("[alert] failed cause=gemini-primary:", err instanceof Error ? err.message : err);
  }
}

/** A mistyped or disabled primary key: once a day, because the credit sits unused. */
export async function noteGeminiKeyRejected(): Promise<void> {
  await once(
    `gemini-rejected:${today()}`,
    "Nothing to Wear: Google rejected GEMINI_API_KEY_PRIMARY, so its credit is not being used. The original key and Claude are covering. Check the key in Railway.",
  );
}
