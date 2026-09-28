/**
 * The backlog drains at boot, with NOBODY using the app.
 *
 * The opportunistic sweep takes two garments per capture, so on 28 Sep the
 * repair of the outage stalled the moment she stopped photographing: eleven
 * garments sat on "New piece" with a fix deployed and nothing to trigger it.
 * A repair that waits for a human is not a repair.
 *
 * Garments fail against a stub Anthropic that answers "credit balance too
 * low", the server restarts with the stub healthy, and nothing touches it.
 * Asserted: an unread garment is read; a "New piece" she SAVED or CONFIRMED is
 * named (saving is not endorsing) while the category she set survives; a
 * garment she renamed keeps her name and gets its blanks filled; one call per
 * garment that needed one.
 * Then a NEW failure with no restart and no request afterwards: the failure
 * starts the drainer, which heals it once the backoff has passed, and stops.
 *
 * Verified both ways: with the boot hook disabled, five checks fail.
 *
 * Starts its own dev server — stop any other `next dev` first.
 *   node testing/label-drain.mjs
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import sharp from "sharp";
import { createClient } from "@libsql/client";
import { chromium } from "playwright";
import { signIn, TEST_INVITE } from "./session.mjs";

const PORT = 3160;
const STUB_PORT = 4599;
const BASE = `http://localhost:${PORT}`;
const DIR = "/tmp/clother-label-retry";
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
async function start() {
  if (server) {
    try { process.kill(-server.pid, "SIGKILL"); } catch {}
    await sleep(2000);
  }
  log.length = 0;
  stamp = `drain-${Date.now()}`;
  server = spawn("npx", ["next", "dev", "-p", String(PORT)], {
    env: { ...process.env, CLOTHER_DATA_DIR: DIR, CLOTHER_INVITE_CODE: TEST_INVITE,
      CLOTHER_VERSION: stamp, ANTHROPIC_API_KEY: "stub-key",
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${STUB_PORT}` },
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
  process.exit(code);
}
await start();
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
await signIn(page, BASE, "label-retry");

let shade = 0;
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
  const res = await page.request.post(`${BASE}/api/capture`, { data: { imageIds: [image.id] } });
  return (await res.json()).data.item.id;
}
const settled = (id) => until(id, async () => ((await row(id))?.label_state !== "pending" ? row(id) : null));


mode = "broke";
const ids = [];
for (let i = 0; i < 4; i++) ids.push(await capture());
for (const id of ids) await settled(id);
const [unread, saved, renamed, confirmedOther] = ids;
// saved: the 28 Sep shape — she saved it through the form, still "New piece".
await set(saved, { label_state: "done", reviewed_via: "edited", reviewed_at: 1, category: "top" });
await set(renamed, { label_state: "done", reviewed_via: "edited", reviewed_at: 1, name: "Mum's jumper" });
await set(confirmedOther, { label_state: "done", reviewed_via: "confirmed", reviewed_at: 1 });
for (const id of ids) await age(id);
mode = "ok";
const before = calls;
console.log("restarting with the model healthy, and touching nothing");
await start();
const drained = await until("drain", () => /\[label\] census after-drain/.test(logText()), 120000);
check("the boot drain finishes and reports", Boolean(drained));
const r = {};
for (const id of ids) r[id] = await row(id);
check("an unread garment is labelled with nobody using the app", r[unread].name === ANSWER.name, JSON.stringify(r[unread]));
check("a saved 'New piece' gets the model's name", r[saved].name === ANSWER.name, JSON.stringify(r[saved]));
check("…and keeps the category SHE set", (await db.execute({sql:"select category from items where id=?",args:[saved]})).rows[0].category === "top");
const filledRenamed = (await db.execute({ sql: "select name, style_description from items where id=?", args: [renamed] })).rows[0];
check("a garment she renamed KEEPS HER NAME", filledRenamed.name === "Mum's jumper", JSON.stringify(filledRenamed));
check("…and gets the blanks around it filled", Boolean(filledRenamed.style_description), JSON.stringify(filledRenamed));
check("a confirmed 'New piece' is named too — saving is not endorsing", r[confirmedOther].name === ANSWER.name, JSON.stringify(r[confirmedOther]));
check("one model call per garment that needed one", calls - before === 4, `${calls - before}`);
// A NEW failure, no restart, nobody touching anything afterwards: the failure
// itself starts the drainer, which waits out the 1m backoff and heals it.
mode = "broke";
const later = await capture();
await settled(later);
check("a later failure lands `failed`", (await row(later)).label_state === "failed");
check(
  "…and starts the drain by itself",
  Boolean(await until("kick", () => /\[label\] drain start reason=failure/.test(logText()), 15000)),
);
mode = "ok";
// Capture counts attempt 1; backoffSeconds(1) is five minutes. Waited for, not shortened.
const healedLater = await until("later", async () => ((await row(later)).label_state === "done" ? row(later) : null), 420000);
check("…which heals it after the backoff, with no request at all", healedLater?.name === ANSWER.name, JSON.stringify(healedLater));
check(
  "…and then stops rather than ticking over an empty table",
  Boolean(await until("done", () => /reason=failure[\s\S]*drain done remaining=0/.test(logText()), 20000)),
);

console.log(logText().split("\n").filter((l) => /\[label\]/.test(l)).join("\n"));
await browser.close();
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
await shutdown(fails.length ? 1 : 0);
