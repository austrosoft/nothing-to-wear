/**
 * Cost per feature (cost-01): priced when read, "?" never $0, failures counted.
 * Hand-built rows with known answers. No server, no key.
 *
 *   npx tsx testing/cost.mts
 */
import { rmSync } from "node:fs";

const DIR = "/tmp/clother-cost-test";
rmSync(DIR, { recursive: true, force: true });
process.env.CLOTHER_DATA_DIR = DIR;

const { getDb } = await import("@/lib/db");
const t = await import("@/lib/db/schema");
const { costSummary } = await import("@/lib/ai/usage");
const { PRICES } = await import("@/lib/ai/client");

const db = await getDb();
const now = Math.floor(Date.now() / 1000);
const row = (feature: string, model: string, input: number, output: number, ok = 1, daysAgo = 0, extra = {}) =>
  db.insert(t.modelCalls).values({
    accountId: "main", feature, model, inputTokens: input, outputTokens: output,
    ms: 1000, ok, createdAt: now - daysAgo * 86400, ...extra,
  } as never);

await row("label", "claude-opus-5-5", 1_000_000, 0); // $4.00
await row("label", "claude-opus-5-5", 0, 100_000); // $2.00
await row("label", "claude-opus-5-5", 0, 0, 0); // failed, $0 but counted
await row("style_quick", "claude-sonnet-5-5", 0, 0, 1, 0, { cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 }); // $0.10 + $2.50
await row("style_deep", "claude-mystery-9", 10, 10); // no price
await row("label", "claude-opus-5-5", 1_000_000, 0, 1, 5); // $4, 5 days ago
await row("label", "claude-opus-5-5", 1_000_000, 0, 1, 40); // outside 30 days

const [today, week, month] = await costSummary();
let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};
const f = (w: typeof today, k: string) => w.byFeature.find((l) => l.key === k);
check("labels today: 3 calls, 1 failed, $6.00", f(today, "label")?.calls === 3 && f(today, "label")?.failed === 1 && Math.abs((f(today, "label")?.dollars ?? 0) - 6) < 1e-9, JSON.stringify(f(today, "label")));
check("cache reads and writes are priced: quick $2.60", Math.abs((f(today, "style_quick")?.dollars ?? 0) - 2.6) < 1e-9, JSON.stringify(f(today, "style_quick")));
check("a model with no price is ?, never $0", f(today, "style_deep")?.dollars === null);
check("…and so is any total that includes it", today.total.dollars === null);
check("7 days includes the 5-day-old call", f(week, "label")?.calls === 4);
check("30 days excludes the 40-day-old one", f(month, "label")?.calls === 4);
check("per account: named by account, not guessed", month.byAccount.length === 1);
check("every model the app calls has a price", ["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"].every((m) => m in PRICES));
console.log(failures ? `\n${failures} failed` : "\nall good");
process.exit(failures ? 1 : 0);
