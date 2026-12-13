/**
 * "Labels are failing" reaches Dominik — once, and then once more when it heals.
 *
 * "that'd be good, actually, if we had a labels are failing alert somehow, so
 * we know what's going on. I only found out when I ran out of budget."
 *
 * A stub Anthropic answers "credit balance too low" and a local sink stands in
 * for ntfy.sh. Asserted, per alert-01: the first billing failure posts exactly
 * once; five more post nothing; a RESTART posts nothing (the throttle is in the
 * database, and the boot drain runs on every deploy); /admin shows it failing;
 * a success posts one recovery naming a count; nothing from her wardrobe is in
 * any message. With CLOTHER_ALERT_URL unset, the log line, and capture still
 * answers in under a second.
 *
 * Starts its own dev server — stop any other `next dev` first. No key needed.
 *   node testing/alert.mjs
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import sharp from "sharp";
import { createClient } from "@libsql/client";
import { chromium } from "playwright";
import { signIn, TEST_INVITE } from "./session.mjs";

const PORT = 3170;
const STUB_PORT = 4598;
const BASE = `http://localhost:${PORT}`;
const DIR = "/tmp/clother-alert";
const SINK_PORT = 4597;
const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";

const fails = [];
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- the model -------------------------------------------------------------

let mode = "broke";
let calls = 0;
const ANSWER = {
  name: "Stub navy tee",
  category: "top",
  subcategory: "t-shirt",
  brand: null,
  colors: [{ name: "navy", hex: "#1f2a4a" }],
  pattern: "solid",
  material: null,
  formality: 2,
  warmth: 2,
  seasons: ["summer"],
  fit: null,
  size: null,
  care: null,
  styleDescription: "A plain navy tee.",
  uprightRotation: "0",
  confidence: 0.9,
};
const stub = createServer((req, res) => {
  req.resume();
  req.on("end", () => {
    calls++;
    res.setHeader("content-type", "application/json");
    if (mode === "broke") {
      res.statusCode = 400;
      res.end(
        JSON.stringify({
          type: "error",
          error: {
            type: "invalid_request_error",
            message: "Your credit balance is too low to access the Anthropic API.",
          },
        }),
      );
      return;
    }
    res.end(
      JSON.stringify({
        id: `msg_${calls}`,
        type: "message",
        role: "assistant",
        model: "claude-opus-5",
        content: [{ type: "text", text: JSON.stringify(ANSWER) }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    );
  });
});
await new Promise((r) => stub.listen(STUB_PORT, "127.0.0.1", r));

// ---- the app ---------------------------------------------------------------

rmSync(DIR, { recursive: true, force: true });
const log = [];
let server = null;
let stamp = "";
const logText = () => log.join("");
async function start(extra = {}) {
  if (server) {
    try { process.kill(-server.pid, "SIGKILL"); } catch {}
    await sleep(2000);
  }
  log.length = 0;
  stamp = `drain-${Date.now()}`;
  server = spawn("npx", ["next", "dev", "-p", String(PORT)], {
    env: { ...process.env, CLOTHER_DATA_DIR: DIR, CLOTHER_INVITE_CODE: TEST_INVITE,
      CLOTHER_VERSION: stamp, ANTHROPIC_API_KEY: "stub-key",
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${STUB_PORT}`, ...extra },
    stdio: ["ignore", "pipe", "pipe"], detached: true,
  });
  server.stdout.on("data", (d) => log.push(String(d)));
  server.stderr.on("data", (d) => log.push(String(d)));
  for (let i = 0; i < 120; i++) {
    try { if ((await (await fetch(`${BASE}/api/version`)).json())?.data?.version === stamp) break; } catch {}
    await sleep(1000);
  }
  await fetch(`${BASE}/api/health`);
}
async function shutdown(code) {
  try { process.kill(-server.pid, "SIGKILL"); } catch {}
  stub.close();
  sink.close();
  process.exit(code);
}
// ---- the alert sink: every POST it receives, in order ----------------------
const posts = [];
const sink = createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    // The signup buzz (sec-01) shares the channel; this file is about labels,
    // and its fixtures sign up. testing/security.mjs asserts that one.
    if (!/a new account signed up/.test(body)) posts.push(body);
    res.end("ok");
  });
});
await new Promise((r) => sink.listen(SINK_PORT, "127.0.0.1", r));
const SINK = `http://127.0.0.1:${SINK_PORT}/topic`;

await start({ CLOTHER_ALERT_URL: SINK });
const db = createClient({ url: `file:${DIR}/clother.db` });
const row = async (id) =>
  (
    await db.execute({
      sql: `select label_state, ai_generated, name, label_attempts, label_tried_at, reviewed_via
              from items where id = ?`,
      args: [id],
    })
  ).rows[0];
const set = (id, fields) =>
  db.execute({
    sql: `update items set ${Object.keys(fields).map((k) => `${k} = ?`).join(", ")} where id = ?`,
    args: [...Object.values(fields), id],
  });
// Past every backoff, so eligibility is decided by the gate, not the clock.
const age = (id) => set(id, { label_tried_at: Math.floor(Date.now() / 1000) - 86400 });

async function until(what, fn, ms = 60000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(300);
  }
}

await until('boot', () => /\[label\] census boot/.test(logText()), 60000);
const browser = await chromium.launch({ executablePath: EXE });
const page = await (await browser.newContext({ viewport: { width: 430, height: 932 } })).newPage();
const account = await signIn(page, BASE, "alert");

let shade = 0;
let lastCaptureMs = 0;
async function capture() {
  const path = `/tmp/label-retry-${shade}.jpg`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800">
    <rect width="600" height="800" fill="#efece6"/>
    <rect x="150" y="150" width="300" height="500" fill="rgb(${20 + shade * 9},40,${90 + shade})"/>
  </svg>`;
  shade++;
  await writeFile(path, await sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer());
  const up = await page.request.post(`${BASE}/api/images`, {
    multipart: { files: { name: "g.jpg", mimeType: "image/jpeg", buffer: readFileSync(path) } },
  });
  const [image] = (await up.json()).data;
  const t = Date.now();
  const res = await page.request.post(`${BASE}/api/capture`, { data: { imageIds: [image.id] } });
  lastCaptureMs = Date.now() - t;
  return (await res.json()).data.item.id;
}
const settled = (id) => until(id, async () => ((await row(id))?.label_state !== "pending" ? row(id) : null));


mode = "broke";

mode = "broke";
const first = await capture();
await settled(first);
await until("post", () => posts.length >= 1, 15000);
check("the first billing failure posts ONE alert", posts.length === 1, JSON.stringify(posts));
check("…saying what happened", /out of Anthropic credit/.test(posts[0] ?? ""), posts[0]);
check("…and how many wait", /\d+ garments? waiting/.test(posts[0] ?? ""), posts[0]);
const failedRows = (await db.execute("select feature, ok from model_calls where ok = 0")).rows;
check("a FAILED label call is a cost row too (ok 0)", failedRows.some((r) => r.feature === "label"), JSON.stringify(failedRows));
check("…and nothing from her wardrobe", !/New piece|@example\.com/.test(posts.join("\n")), posts.join(" | "));

for (let i = 0; i < 5; i++) await settled(await capture());
await sleep(1500);
check("five more failures post nothing more", posts.length === 1, `${posts.length} posts`);
check("…and say so in the log", /\[alert\] throttled cause=billing/.test(logText()));

// The owner console needs to know who the owner is.
const me = (await db.execute({ sql: "select id from accounts where email = ?", args: [account.email] })).rows[0].id;
await start({ CLOTHER_ALERT_URL: SINK, CLOTHER_OWNER_ACCOUNT: String(me) });
await until("boot", () => /\[label\] drain (done|waiting)/.test(logText()), 60000);
await settled(await capture());
await sleep(1500);
check("A RESTART POSTS NOTHING — the throttle lives in the database", posts.length === 1, `${posts.length} posts`);

await page.goto(`${BASE}/admin`);
const labels = await page.getByTestId("labels-status").innerText();
check("/admin says labels are failing, and why", /Failing since \d\d:\d\d UTC \(billing\)/.test(labels), labels);
check("…and how many wait", /\d+ waiting/.test(labels), labels);

mode = "ok";
const good = await capture();
await settled(good);
await until("recovery", () => posts.length >= 2, 15000);
check("the first good read posts ONE recovery", posts.length === 2, JSON.stringify(posts));
check("…naming a count", /labels working again — (\d+ garments? catching up|nothing waiting)/.test(posts[1] ?? ""), posts[1]);
await settled(await capture());
await sleep(1500);
check("…and only one", posts.length === 2, `${posts.length} posts`);
await page.goto(`${BASE}/admin`);
const after = await page.getByTestId("labels-status").innerText();
// innerText is post-CSS, so the uppercase label reads "LABELS"; match the state.
check("/admin says working again", /Working/.test(after) && !/Failing/.test(after), after);

// Unset: a log line, and capture is not slowed by anything alert-shaped.
await start({ CLOTHER_ALERT_URL: "" });
mode = "broke";
// Warm the route: under `next dev` the first request after a restart pays for
// compiling it, which measures the dev server, not capture. The timed capture
// below is the second, after the alert state and the log are reset.
await settled(await capture());
await db.execute("delete from label_alerts");
log.length = 0;
const unsent = await capture();
const took = lastCaptureMs;
await settled(unsent);
check(
  "unset URL: the alert is logged instead",
  Boolean(await until("log", () => /\[alert\] not sent \(no CLOTHER_ALERT_URL\): Nothing to Wear: labels failing/.test(logText()), 15000)),
);
check("…and nothing was posted", posts.length === 2, `${posts.length} posts`);
check("capture still answers in under a second", took < 1000, `${took}ms`);

console.log(logText().split("\n").filter((l) => /\[alert\]/.test(l)).join("\n"));
await browser.close();
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
await shutdown(fails.length ? 1 : 0);
