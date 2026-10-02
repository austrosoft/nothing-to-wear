import { getDb, sqlClient } from "@/lib/db";

/**
 * For /admin → Activity: when each account was last active, and what happened
 * per day. COUNTS AND TIMES ONLY — the same rule as the rest of the console.
 * Every query below selects an account id, a timestamp and a count; nothing
 * here can carry a garment name, a wear note or a stylist request, because no
 * column holding one is ever read.
 *
 * Built from tables that already exist, no migration:
 *   added  — items.created_at (the instant the shutter closed, since capture-first)
 *   runs   — stylist_events where event = 'session.start'
 *   saved  — outfits.created_at, every source: a look from the stylist and one
 *            assembled by hand are both a look she kept
 *   worn   — wears.created_at, the day it was LOGGED, not `worn_on`: this is
 *            a measure of use of the app, and a wearing logged today for last
 *            Tuesday is activity today
 *
 * "Last active" is the latest of those plus `sessions.created_at` (a sign-in).
 * Sessions have no last-used column, and adding one would mean a write on
 * every request to answer a question asked once a week — so it is the latest
 * thing the account DID, which undercounts somebody who only browses.
 * Deliberately excluded: items.updated_at and model_calls, which the
 * background label drain writes on boot with nobody using the app.
 *
 * Days are UTC, matching the Cost section beside it.
 */

export const ACTIVITY_DAYS = 14;

export type ActivityKind = "added" | "runs" | "saved" | "worn";
export const ACTIVITY_KINDS: readonly ActivityKind[] = [
  "added",
  "runs",
  "saved",
  "worn",
];
export type ActivityCounts = Record<ActivityKind, number>;

export interface AccountActivity {
  id: string;
  email: string | null;
  name: string;
  /** Unix seconds, or null when the account has done nothing we record. */
  lastActive: number | null;
  today: ActivityCounts;
  week: ActivityCounts;
}

export interface DayActivity extends ActivityCounts {
  /** "2026-10-02", UTC. */
  day: string;
}

export interface ActivitySummary {
  /** The instant it was computed (unix seconds), so "2h ago" renders from the same clock. */
  now: number;
  accounts: AccountActivity[];
  /** Newest first, exactly ACTIVITY_DAYS of them, zeros included. */
  days: DayActivity[];
}

const zero = (): ActivityCounts => ({ added: 0, runs: 0, saved: 0, worn: 0 });

/** "2026-10-02" for a unix-seconds instant, in UTC. */
export function utcDay(seconds: number): string {
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}

export async function activitySummary(
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<ActivitySummary> {
  await getDb();
  const todayStart = Math.floor(nowSeconds / 86400) * 86400;
  const since = todayStart - (ACTIVITY_DAYS - 1) * 86400;
  const weekStart = todayStart - 6 * 86400;

  /*
   * Migration 020 wrote a `version.switch` row for every classic account at
   * the instant it ran (session_id 'switch-default') — the app's act, not the
   * person's, and counting it made every such account "last active" on the
   * day of that deploy. Excluded by the same marker /admin's switch history
   * uses to tell it apart.
   *
   * Capped at NOW: a row stamped in the future (a clock that ran ahead) would
   * otherwise read "last active just now" for ever.
   */
  const accounts = await sqlClient.execute({
    sql: `
    SELECT a.id, a.email, a.name,
      (SELECT max(created_at) FROM sessions       WHERE account_id = a.id AND created_at <= ?1) AS s,
      (SELECT max(created_at) FROM items          WHERE account_id = a.id AND created_at <= ?1) AS i,
      (SELECT max(created_at) FROM stylist_events WHERE account_id = a.id AND created_at <= ?1
                                                    AND session_id <> 'switch-default') AS e,
      (SELECT max(created_at) FROM outfits        WHERE account_id = a.id AND created_at <= ?1) AS o,
      (SELECT max(created_at) FROM wears          WHERE account_id = a.id AND created_at <= ?1) AS w
    FROM accounts a`,
    args: [nowSeconds],
  });

  const counted = await sqlClient.execute({
    sql: `
      SELECT account_id, kind, (created_at / 86400) * 86400 AS day_start, count(*) AS n FROM (
        SELECT account_id, 'added' AS kind, created_at FROM items WHERE created_at >= ?
        UNION ALL
        SELECT account_id, 'runs', created_at FROM stylist_events
          WHERE event = 'session.start' AND created_at >= ?
        UNION ALL
        SELECT account_id, 'saved', created_at FROM outfits WHERE created_at >= ?
        UNION ALL
        SELECT account_id, 'worn', created_at FROM wears WHERE created_at >= ?
      )
      WHERE created_at < ?
      GROUP BY account_id, kind, day_start`,
    args: [since, since, since, since, todayStart + 86400],
  });

  const days = new Map<number, DayActivity>();
  for (let d = todayStart; d >= since; d -= 86400)
    days.set(d, { day: utcDay(d), ...zero() });

  const perAccount = new Map<
    string,
    { today: ActivityCounts; week: ActivityCounts }
  >();
  for (const r of counted.rows) {
    const id = String(r.account_id);
    const kind = String(r.kind) as ActivityKind;
    const dayStart = Number(r.day_start);
    const n = Number(r.n);
    const bucket = days.get(dayStart);
    if (bucket) bucket[kind] += n;
    const mine = perAccount.get(id) ?? { today: zero(), week: zero() };
    perAccount.set(id, mine);
    if (dayStart === todayStart) mine.today[kind] += n;
    if (dayStart >= weekStart) mine.week[kind] += n;
  }

  const rows: AccountActivity[] = accounts.rows.map((r) => {
    const times = [r.s, r.i, r.e, r.o, r.w]
      .filter((v) => v !== null && v !== undefined)
      .map(Number);
    const mine = perAccount.get(String(r.id));
    return {
      id: String(r.id),
      email: r.email === null ? null : String(r.email),
      name: String(r.name),
      lastActive: times.length ? Math.max(...times) : null,
      today: mine?.today ?? zero(),
      week: mine?.week ?? zero(),
    };
  });
  // Most recently active first; never-active accounts last.
  rows.sort((a, b) => (b.lastActive ?? -1) - (a.lastActive ?? -1));

  return { now: nowSeconds, accounts: rows, days: [...days.values()] };
}

/** "just now", "12 min ago", "2h ago", "3d ago" — rounded down, never "in 5 min". */
export function ago(
  seconds: number,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  const d = Math.max(0, nowSeconds - seconds);
  if (d < 60) return "just now";
  if (d < 3600) return `${Math.floor(d / 60)} min ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
  return `${Math.floor(d / 86400)}d ago`;
}
