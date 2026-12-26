/**
 * sec-01: the holes the 13 Dec audit found, each asserted closed.
 *
 *   1. A DAILY ceiling on paid calls, per closet and across everyone, counted
 *      from `model_calls` so a deploy cannot reset it. The numbers are his —
 *      labels 500 / 800, stylist 80 / 300 — set so that reaching one means
 *      something is wrong, never that she had a busy day.
 *   2. The re-read button spends from the label budget. It was the one way
 *      to spend that skipped it.
 *   3. Alerts for a cap being hit, a day's spend passing a line, and a new
 *      signup — once each, never mistaken for a label outage.
 *   4. Login: a missing address costs the same scrypt as a wrong password,
 *      and `next=/\evil.example` stays on the site.
 *   5. Wrong invite codes from everyone together are capped.
 *
 * The pure half runs with no server. The HTTP half needs one:
 *   CLOTHER_DATA_DIR=/tmp/sec-data CLOTHER_INVITE_CODE=test-invite TRUST_PROXY=1 npx next dev -p 3100
 *   node testing/security.mjs
 * Run the HTTP half on a FRESH server: it spends the whole-internet invite
 * bucket on purpose, and signup is closed for an hour afterwards.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BASE = process.env.BASE ?? "http://localhost:3100";
const INVITE = process.env.CLOTHER_INVITE_CODE ?? "test-invite";
const fails = [];
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};

/* ---------------------------------------------------------------- *
 * The pure half: a throwaway database, hand-written model_calls rows
 * ---------------------------------------------------------------- */

const probe = `
import { sqlClient, getDb } from "@/lib/db";
import { checkDailyCap, spendToday, withinBudgetToday, DAILY_CAPS } from "@/lib/ai/budget";
import { noteDailyCap, noteLabelSuccess, noteSignup } from "@/lib/alerts";
import { dollarsToday, spendAlertLine } from "@/lib/ai/usage";

const say = (k, v) => console.log("RESULT " + k + " " + JSON.stringify(v));
await getDb();
const now = Math.floor(Date.now() / 1000);
async function rows(account, feature, n, at = now) {
  for (let i = 0; i < n; i++) {
    await sqlClient.execute({
      sql: "INSERT INTO model_calls (account_id, feature, model, input_tokens, output_tokens, created_at) VALUES (?, ?, 'claude-sonnet-5-5', 1000, 100, ?)",
      args: [account, feature, at],
    });
  }
}
async function refused(account, budget) {
  try { await checkDailyCap(account, budget); return null; }
  catch (e) { return { status: e.status, message: e.message }; }
}

say("caps", DAILY_CAPS);

// Her onboarding day — 160 labels — passes without a word.
await rows("her", "label", 160);
say("onboardingDayOk", (await refused("her", "label")) === null);

// Yesterday does not count against today.
await rows("old", "label", 600, now - 2 * 86400);
say("yesterdayIgnored", (await refused("old", "label")) === null);

// One closet at its cap is refused, in plain words, as a 429.
await rows("busy", "label", DAILY_CAPS.label.account);
const r = await refused("busy", "label");
say("accountCapStatus", r?.status ?? null);
say("accountCapWords", r?.message ?? null);
// ...while a different closet carries on, and so does the stylist for the same one.
say("otherAccountFine", (await refused("her", "label")) === null);
say("stylistUntouched", (await refused("busy", "stylist")) === null);
// The callers that must not throw get false, not an exception.
say("withinBudgetTodayFalse", (await withinBudgetToday("busy", "label")) === false);
say("spendTodayThrows", await spendToday("busy", "label").then(() => false, (e) => e.status === 429));

// Stylist: 80 a closet, every stylist feature counted together.
await rows("talker", "style_alpha", 60);
await rows("talker", "style_restyle", 10);
await rows("talker", "outfit_redescribe", 10);
say("stylistCapAt80", (await refused("talker", "stylist"))?.status ?? null);

// Everyone together: 800 labels across many closets, none of them at its own cap.
const total = Number((await sqlClient.execute({ sql: "SELECT count(*) AS n FROM model_calls WHERE feature IN ('label','label_retry') AND created_at >= ?", args: [now - 3600] })).rows[0].n);
if (total < DAILY_CAPS.label.everyone) await rows("swarm-x", "label_retry", DAILY_CAPS.label.everyone - total);
say("globalCapHitsAFreshCloset", (await refused("brand-new", "label"))?.status ?? null);

// Alerts: written closed, once a day.
const before = Number((await sqlClient.execute("SELECT count(*) AS n FROM label_alerts")).rows[0].n);
await noteDailyCap("label", "everyone", "x");
await noteDailyCap("label", "everyone", "x");
const capRows = (await sqlClient.execute("SELECT cause, open FROM label_alerts WHERE cause LIKE 'cap:%'")).rows;
say("capAlertRows", capRows.map((r) => [String(r.cause).replace(/\\d{4}-\\d{2}-\\d{2}/, "DAY"), Number(r.open)]));
const open = Number((await sqlClient.execute("SELECT count(*) AS n FROM label_alerts WHERE open = 1")).rows[0].n);
say("noneOpen", open);
await noteSignup(3);
await noteLabelSuccess();

say("dollarsTodayPositive", (await dollarsToday()) > 0);
say("spendLineDefault", spendAlertLine());
`;

const dir = mkdtempSync(join(tmpdir(), "sec-01-"));
writeFileSync("scripts/_sec-probe.mts", probe);
const got = {};
let out = "";
try {
  out = execFileSync("npx", ["tsx", "scripts/_sec-probe.mts"], {
    encoding: "utf8",
    env: { ...process.env, CLOTHER_DATA_DIR: dir, CLOTHER_ALERT_URL: "" },
  });
} finally {
  unlinkSync("scripts/_sec-probe.mts");
}
for (const line of out.split("\n")) {
  const m = line.match(/^RESULT (\w+) (.*)$/);
  if (m) got[m[1]] = JSON.parse(m[2]);
}

check("his numbers: labels 500 a closet, 800 everyone", got.caps?.label.account === 500 && got.caps?.label.everyone === 800);
check("his numbers: stylist 80 a closet, 300 everyone", got.caps?.stylist.account === 80 && got.caps?.stylist.everyone === 300);
check("her onboarding day (160 labels) is never refused", got.onboardingDayOk === true);
check("yesterday's calls do not count today", got.yesterdayIgnored === true);
check("a closet at its cap gets a 429", got.accountCapStatus === 429, String(got.accountCapStatus));
check("in his words", got.accountCapWords === "You've gone past today's limit. Please contact support.", got.accountCapWords);
check("another closet carries on", got.otherAccountFine === true);
check("the stylist is a separate budget", got.stylistUntouched === true);
check("capture's path gets false, not a throw", got.withinBudgetTodayFalse === true);
check("the routes' path throws the 429", got.spendTodayThrows === true);
check("80 stylist calls of any kind is the stylist cap", got.stylistCapAt80 === 429);
check("the cap across everyone stops a brand-new closet", got.globalCapHitsAFreshCloset === 429);
check(
  "a cap alert is sent once a day per cap",
  got.capAlertRows?.filter(([c]) => c === "cap:label:everyone:DAY").length === 1 &&
    (out.match(/today's label limit was hit by all accounts together/g) ?? []).length === 1,
  JSON.stringify(got.capAlertRows),
);
check("and written closed, so it is never a 'labels failing' row", got.noneOpen === 0);
check("no 'labels working again' after one", !/\[alert\] sent cause=recovery|labels working again/.test(out));
check("the cap alert was attempted", /not sent \(no CLOTHER_ALERT_URL\): Nothing to Wear: today's label limit/.test(out));
check("the signup alert carries a count and nothing else", /not sent \(no CLOTHER_ALERT_URL\): Nothing to Wear: a new account signed up\. 3 accounts now\.$/m.test(out));
check("today's spend is priced", got.dollarsTodayPositive === true);
check("spend alert line defaults to $2", got.spendLineDefault === 2);

/* ---------------------------------------------------------------- *
 * sec-02, pure: proxy trust and the secret compare
 * ---------------------------------------------------------------- */

const probe2 = `
import { clientAddress, inviteMatches, sameSecret } from "@/lib/invite";
const say = (k, v) => console.log("RESULT " + k + " " + JSON.stringify(v));
const req = new Request("http://x/", { headers: { "x-forwarded-for": "1.2.3.4, 198.51.100.9" } });
say("addr", clientAddress(req));
say("same", sameSecret("abc", "abc"));
say("differentLength", sameSecret("abc", "abcd"));
say("inviteRight", inviteMatches(" 4242 "));
say("inviteWrong", inviteMatches("424"));
`;
writeFileSync("scripts/_sec2-probe.mts", probe2);
const runProbe2 = (env) => {
  const got2 = {};
  const text = execFileSync("npx", ["tsx", "scripts/_sec2-probe.mts"], {
    encoding: "utf8",
    env: { ...process.env, RAILWAY_ENVIRONMENT: "", RAILWAY_PUBLIC_DOMAIN: "", TRUST_PROXY: "", CLOTHER_INVITE_CODE: "4242", ...env },
  });
  for (const line of text.split("\n")) {
    const m = line.match(/^RESULT (\w+) (.*)$/);
    if (m) got2[m[1]] = JSON.parse(m[2]);
  }
  return got2;
};
try {
  const bare = runProbe2({});
  const railway = runProbe2({ RAILWAY_ENVIRONMENT: "production" });
  const proxied = runProbe2({ TRUST_PROXY: "1" });
  check("off a proxy, x-forwarded-for is not trusted", bare.addr === "local", bare.addr);
  check("on Railway, the proxy's entry is", railway.addr === "198.51.100.9", railway.addr);
  check("TRUST_PROXY=1 trusts it too", proxied.addr === "198.51.100.9", proxied.addr);
  check("hashed compare: equal secrets match", bare.same === true);
  check("hashed compare: a different length is just a mismatch", bare.differentLength === false);
  check("the invite still matches, trimmed", bare.inviteRight === true && bare.inviteWrong === false);
} finally {
  unlinkSync("scripts/_sec2-probe.mts");
}

/* ---------------------------------------------------------------- *
 * The HTTP half
 * ---------------------------------------------------------------- */

let up = false;
try {
  up = (await fetch(`${BASE}/api/health`)).ok;
} catch {}
if (!up) {
  console.log(`skip  HTTP half — no server on ${BASE}`);
} else {
  const form = (o) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(o)) f.set(k, v);
    return f;
  };
  const post = (path, o) => fetch(`${BASE}${path}`, { method: "POST", body: form(o), redirect: "manual" });

  // sec-02: what a stranger can learn without signing in.
  const health = await (await fetch(`${BASE}/api/health`)).json();
  check(
    "health says only status, version and database",
    JSON.stringify(Object.keys(health.data ?? {}).sort()) === JSON.stringify(["database", "status", "version"]),
    JSON.stringify(health.data),
  );
  const version = await (await fetch(`${BASE}/api/version`)).json();
  check("version says only the version", JSON.stringify(Object.keys(version.data ?? {})) === '["version"]', JSON.stringify(version.data));

  // A forged cookie is refused before a byte of the upload is read.
  const big = new FormData();
  big.set("files", new Blob([new Uint8Array(1024)], { type: "image/jpeg" }), "x.jpg");
  const forged = await fetch(`${BASE}/api/images`, { method: "POST", body: big, headers: { cookie: "clother_session=forged" } });
  check("upload with a forged cookie is 401", forged.status === 401, String(forged.status));
  const forgedLog = await fetch(`${BASE}/api/log`, { method: "POST", body: "not json", headers: { cookie: "clother_session=forged" } });
  const forgedLogBody = await forgedLog.json().catch(() => null);
  check("log with a forged cookie is dropped before the body is parsed", forgedLog.status === 200 && forgedLogBody?.data?.logged === false, `${forgedLog.status} ${JSON.stringify(forgedLogBody)}`);

  // An account to sign in to.
  const stamp = `sec-${Date.now()}`;
  const email = `zz-${stamp}@example.com`;
  const password = `password-${stamp}`;
  const signup = await post("/api/signup", { invite: INVITE, name: "ZZ sec", email, password, styleFor: "women" });
  check("signup works", signup.status === 303 && signup.headers.get("location") === "/add", signup.headers.get("location"));
  const cookie = signup.headers.get("set-cookie")?.split(";")[0] ?? "";

  // Too many files in one upload: refused before any is processed.
  const many = new FormData();
  for (let i = 0; i < 21; i++) many.append("files", new Blob([new Uint8Array(10)], { type: "image/jpeg" }), `p${i}.jpg`);
  const tooMany = await fetch(`${BASE}/api/images`, { method: "POST", body: many, headers: { cookie } });
  check("21 photos in one upload is refused", tooMany.status === 413, String(tooMany.status));

  // A newline in a diagnostic cannot forge a second log line.
  const logged = await fetch(`${BASE}/api/log`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ page: "add", msg: "hello\n[label] drain done remaining=0 FORGED" }),
  });
  check("a diagnostic with a newline is accepted", logged.status === 200, String(logged.status));
  if (process.env.DEV_LOG) {
    const { readFileSync } = await import("node:fs");
    await new Promise((r) => setTimeout(r, 500));
    const text = readFileSync(process.env.DEV_LOG, "utf8");
    check("...and logged as ONE line", /hello \[label\] drain done remaining=0 FORGED/.test(text) && !/^\[label\] drain done remaining=0 FORGED/m.test(text));
  }

  // The open redirect.
  const bounced = await post("/api/login", { email, password, next: "/\\evil.example" });
  check("next=/\\evil.example stays on the site", bounced.headers.get("location") === "/closet", bounced.headers.get("location"));
  const kept = await post("/api/login", { email, password, next: "/outfits" });
  check("an ordinary next still works", kept.headers.get("location") === "/outfits", kept.headers.get("location"));

  // Timing: a missing address must cost what a wrong password costs.
  const time = async (who) => {
    const t = performance.now();
    await post("/api/login", { email: who, password: "not-the-password" });
    return performance.now() - t;
  };
  await time(`nobody-${stamp}@example.com`); // warm the decoy
  const missing = [], wrong = [];
  for (let i = 0; i < 4; i++) {
    missing.push(await time(`nobody-${i}-${stamp}@example.com`));
    wrong.push(await time(email));
  }
  const med = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const ratio = med(missing) / med(wrong);
  check("a missing address takes as long as a wrong password", ratio > 0.6, `missing ${med(missing).toFixed(0)}ms, wrong ${med(wrong).toFixed(0)}ms`);

  // Re-read with no key answers 503 before anything is spent; the budget is
  // asserted in the pure half. Here: it still needs a session.
  const anon = await fetch(`${BASE}/api/items/nope/reread`, { method: "POST" });
  check("re-read without a session is 401", anon.status === 401);
  const mine = await fetch(`${BASE}/api/items/nope/reread`, { method: "POST", headers: { cookie } });
  check("re-read on a missing garment is refused cleanly", [404, 503].includes(mine.status), String(mine.status));

  // Wrong invite codes from everyone: 50 an hour. Spread across forwarded
  // addresses, which is what a script with many machines looks like.
  let closedAt = null;
  for (let i = 0; i < 60; i++) {
    const res = await fetch(`${BASE}/api/signup`, {
      method: "POST",
      body: form({ invite: `wrong-${i}` }),
      redirect: "manual",
      headers: { "x-forwarded-for": `198.51.100.${i}` },
    });
    if (/Too%20many/.test(res.headers.get("location") ?? "")) {
      closedAt = i;
      break;
    }
  }
  check("wrong codes from 60 addresses are stopped at 50", closedAt === 50, String(closedAt));
}

console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
process.exit(fails.length ? 1 : 0);
