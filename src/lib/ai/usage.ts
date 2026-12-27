import { getDb } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { sql } from "drizzle-orm";

/**
 * One row per Claude call, written where the call is made (cost-01). Shared:
 * the alpha stylist imports it and records its own feature, `style_alpha`.
 *
 * Tokens and timings only — no prompt, no answer, no garment data. A FAILED
 * call is recorded too (tokens 0, ok 0): a bill with calls the report cannot
 * see is the drift this exists to catch.
 *
 * Recording never throws into the call it measures.
 */
export type ModelFeature =
  | "label"
  | "label_retry"
  /** The one-off model comparison (label-eval.ts). Not her label budget. */
  | "label_eval"
  | "style_quick"
  | "style_deep"
  | "style_alpha"
  /** Virtual try-on (tryon-01): a GEMINI image call, not Claude — same table. */
  | "tryon"
  /** The try-on lab route (CLOTHER_TRYON_LAB=1 only): raw experiments. */
  | "tryon_lab"
  /** The try-on face box (preview-01): a cheap Claude vision call, once per kept photo. */
  | "tryon_face"
  /** Re-describing an outfit after she changed its pieces (outfit-edit-01). */
  | "outfit_redescribe"
  /** layer-01: the stylist re-describing a look after she added a piece to it. */
  | "style_restyle";

interface UsageLike {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

async function record(
  accountId: string,
  feature: ModelFeature,
  model: string,
  usage: UsageLike | null,
  ms: number,
  ok: boolean,
): Promise<void> {
  try {
    const db = await getDb();
    await db.insert(t.modelCalls).values({
      accountId,
      feature,
      model,
      inputTokens: usage?.input_tokens ?? 0,
      outputTokens: usage?.output_tokens ?? 0,
      cacheReadTokens: usage?.cache_read_input_tokens ?? 0,
      cacheWriteTokens: usage?.cache_creation_input_tokens ?? 0,
      ms: Math.max(0, Math.round(ms)),
      ok: ok ? 1 : 0,
      createdAt: Math.floor(Date.now() / 1000),
    });
    void checkSpend();
  } catch (err) {
    console.warn(`[cost] call not recorded (${feature}):`, err instanceof Error ? err.message : err);
  }
}

/* sec-01: a phone buzz the first time a UTC day's AI spend passes a line.
 * Checked at most once a minute, after a row is written; priced from PRICES
 * like everything else here. An unpriced model counts as $0 for this purpose
 * only — /admin still shows it as "?". */
const SPEND_CHECK_MS = 60_000;
const spendState = globalThis as unknown as { __clotherSpendCheck?: number };

export function spendAlertLine(): number {
  const n = Number.parseFloat(process.env.CLOTHER_SPEND_ALERT_USD ?? "");
  return Number.isFinite(n) && n > 0 ? n : 2;
}

export async function dollarsToday(): Promise<number> {
  const { priceOf } = await import("./client");
  const db = await getDb();
  const d = new Date();
  const since = Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 1000);
  const rows = await db
    .select()
    .from(t.modelCalls)
    .where(sql`${t.modelCalls.createdAt} >= ${since}`);
  let dollars = 0;
  for (const r of rows) {
    dollars +=
      priceOf(r.model, {
        input: r.inputTokens,
        output: r.outputTokens,
        cacheRead: r.cacheReadTokens,
        cacheWrite: r.cacheWriteTokens,
      }) ?? 0;
  }
  return dollars;
}

async function checkSpend(): Promise<void> {
  const now = Date.now();
  if (now - (spendState.__clotherSpendCheck ?? 0) < SPEND_CHECK_MS) return;
  spendState.__clotherSpendCheck = now;
  try {
    const line = spendAlertLine();
    const dollars = await dollarsToday();
    if (dollars < line) return;
    const { noteDailySpend } = await import("@/lib/alerts");
    await noteDailySpend(dollars, line);
  } catch (err) {
    console.warn("[cost] spend check failed:", err instanceof Error ? err.message : err);
  }
}

/**
 * Makes one Claude call and records it, success or failure. The call's own
 * result or error passes through untouched.
 */
export async function metered<T extends { usage?: UsageLike | null }>(
  accountId: string,
  feature: ModelFeature,
  model: string,
  call: () => Promise<T>,
): Promise<T> {
  const started = Date.now();
  try {
    const response = await call();
    await record(accountId, feature, model, response.usage ?? null, Date.now() - started, true);
    return response;
  } catch (err) {
    await record(accountId, feature, model, null, Date.now() - started, false);
    throw err;
  }
}

export interface CostLine {
  key: string;
  calls: number;
  failed: number;
  /** Null when any call in the line used a model with no price: shown as "?". */
  dollars: number | null;
  medianMs: number | null;
}

export interface CostWindow {
  label: "Today" | "7 days" | "30 days";
  byFeature: CostLine[];
  byAccount: CostLine[];
  total: CostLine;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * For /admin: what the Claude calls cost, per feature and per account, over
 * today (UTC), 7 and 30 days. Priced NOW from PRICES, never from a stored
 * number, and "?" rather than $0 when a model has no price.
 */
export async function costSummary(): Promise<CostWindow[]> {
  const { priceOf } = await import("./client");
  const db = await getDb();
  const now = Math.floor(Date.now() / 1000);
  const since30 = now - 30 * 86400;
  const rows = await db
    .select()
    .from(t.modelCalls)
    .where(sql`${t.modelCalls.createdAt} >= ${since30}`);
  const accounts = new Map(
    (await db.select({ id: t.accounts.id, name: t.accounts.name }).from(t.accounts)).map((a) => [
      a.id,
      a.name,
    ]),
  );

  const line = (key: string, group: typeof rows): CostLine => {
    let dollars: number | null = 0;
    for (const r of group) {
      const p = priceOf(r.model, {
        input: r.inputTokens,
        output: r.outputTokens,
        cacheRead: r.cacheReadTokens,
        cacheWrite: r.cacheWriteTokens,
      });
      dollars = p === null || dollars === null ? null : dollars + p;
    }
    return {
      key,
      calls: group.length,
      failed: group.filter((r) => !r.ok).length,
      dollars,
      medianMs: median(group.filter((r) => r.ok).map((r) => r.ms)),
    };
  };
  const groupBy = (group: typeof rows, keyOf: (r: (typeof rows)[number]) => string) => {
    const buckets = new Map<string, typeof rows>();
    for (const r of group) buckets.set(keyOf(r), [...(buckets.get(keyOf(r)) ?? []), r]);
    return [...buckets.entries()]
      .map(([k, g]) => line(k, g))
      .sort((a, b) => b.calls - a.calls);
  };

  const midnight = new Date();
  midnight.setUTCHours(0, 0, 0, 0);
  const windows: [CostWindow["label"], number][] = [
    ["Today", Math.floor(midnight.getTime() / 1000)],
    ["7 days", now - 7 * 86400],
    ["30 days", since30],
  ];
  return windows.map(([label, from]) => {
    const inside = rows.filter((r) => r.createdAt >= from);
    return {
      label,
      byFeature: groupBy(inside, (r) => r.feature),
      byAccount: groupBy(inside, (r) => accounts.get(r.accountId) ?? r.accountId),
      total: line("total", inside),
    };
  });
}
