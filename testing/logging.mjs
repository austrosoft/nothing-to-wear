/**
 * Client diagnostics reach the server log, and carry nothing they should not.
 *
 * The route parsed the body and then logged only when NODE_ENV was not
 * production, so every entry a phone sent from the live app was accepted and
 * dropped. That is what cost an hour on the split jeans: the proxy stream gave
 * paths and timings but could not say WHICH control fired.
 *
 * TWO ASSERTIONS WITH TEETH, and neither is "it returns 200" — the broken
 * version returned 200 too.
 *   1. A file's NAME never leaves the browser. These entries land in Railway's
 *      log store, outside the data directory and outside the backup, and the
 *      name is the only field in `describeFile` that carries anything of hers.
 *   2. A signed-out request is dropped, not attributed.
 *
 * What it cannot check from here is the server's stdout — the log line itself
 * is verified by reading the dev server's output, which this drives by
 * pointing at a known file.
 *
 * Run:
 *   CLOTHER_DATA_DIR=/tmp/clother-log CLOTHER_INVITE_CODE=test-invite \
 *     npx next dev -p 3100 > /tmp/log-dev.log 2>&1
 *   node testing/logging.mjs /tmp/log-dev.log
 */
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { signIn } from "./session.mjs";

const BASE = "http://localhost:3100";
const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const SERVER_LOG = process.argv[2] ?? "/tmp/log-dev.log";
const fails = [];
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};

const browser = await chromium.launch({ executablePath: EXE });
const ctx = await browser.newContext({ viewport: { width: 430, height: 932 } });
const page = await ctx.newPage();

/* ---------------------------------------------------------------- *
 * The name never leaves the browser
 * ---------------------------------------------------------------- */

// Read the real function rather than a copy, the way catalogue-budget does.
const src = readFileSync("src/lib/debug.ts", "utf8");
const fn = src.slice(src.indexOf("export function describeFile("));
check(
  "describeFile does not send a file's name",
  !/file\.name/.test(fn.slice(0, fn.indexOf("}"))),
  "the one field carrying anything of hers, and it has never answered a question",
);
check(
  "but keeps what has answered questions",
  /file\.type/.test(fn) && /file\.size/.test(fn),
  "a 0-byte file or an unexpected image/heic is the answer",
);

/* ---------------------------------------------------------------- *
 * Signed out is dropped, not attributed
 * ---------------------------------------------------------------- */

await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
const anon = await page.evaluate(async () => {
  const r = await fetch("/api/log", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ page: "zz", msg: "ZZANON should not be logged" }),
  });
  return (await r.json()).data;
});
// Dropped or refused — either is correct, and the assertion that matters is
// the one at the bottom: the text is nowhere in the server's output.
check(
  "a signed-out entry is never logged",
  anon?.logged !== true,
  JSON.stringify(anon) ?? "no envelope",
);

/* ---------------------------------------------------------------- *
 * Signed in, it reaches the server log
 * ---------------------------------------------------------------- */

await signIn(page, BASE, "logging");
const stamp = `ZZMARK-${Date.now()}`;
const mine = await page.evaluate(async (m) => {
  const r = await fetch("/api/log", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ page: "zz", msg: m, data: { size: 1234, type: "image/jpeg" } }),
  });
  return (await r.json()).data;
}, stamp);
check("a signed-in entry is logged", mine?.logged === true, JSON.stringify(mine));

await page.waitForTimeout(600);
let server = "";
try {
  server = readFileSync(SERVER_LOG, "utf8");
} catch {
  server = "";
}
if (!server) {
  console.log(`      (no server log at ${SERVER_LOG}; skipping the stdout checks)`);
} else {
  check("and the line is in the server's output", server.includes(stamp));
  /*
   * Pulled apart with `includes` rather than matched with a regex. The first
   * version of this built the pattern with `new RegExp` inside a template
   * literal and over-escaped its brackets, so it tested for a literal
   * backslash and could not have passed whatever the app did — the same
   * assertion-that-cannot-fail this file exists to avoid.
   */
  const line = server.split("\n").find((l) => l.includes(stamp)) ?? "";
  const who = line.slice(line.indexOf("] ") + 2).split(" ")[0];
  check(
    "prefixed with an account id, not an email",
    line.startsWith("[client zz] ") && who.length > 0 && !who.includes("@"),
    line.slice(0, 80) || "no line",
  );
  check(
    "and the address is nowhere in the log",
    !server.includes("@example.com"),
    "it adds nothing that ties entries together",
  );
  check("and the data it was given", server.includes('"size":1234'));
  check("the signed-out entry is nowhere in it", !server.includes("ZZANON"));
}

console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(", ")}` : "\nall good");
await browser.close();
process.exit(fails.length ? 1 : 0);
