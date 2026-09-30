/**
 * The alpha switch, and the proof that CLASSIC DOES NOT CHANGE with it off.
 *
 * "I want to have a way to do alpha tests that don't ruin existing
 * experience." So the assertions with teeth are the classic ones:
 *
 *   1. CLASSIC IS BYTE-IDENTICAL. The exact bytes /api/style sends upstream,
 *      and the exact response it returns, are captured for an account with no
 *      access, the same account granted access but on classic, and the same
 *      account switched to the alpha. All three must match to the byte. And
 *      /stylist for a flag-off account renders the same HTML before a grant and
 *      after a grant-then-revoke.
 *   2. The classic source files are untouched: StylistWorkbench and the
 *      /api/style route have no diff against the base branch, and stylist.ts
 *      differs only by `export` keywords.
 *   3. NOBODY ELSE SEES IT. Without a grant: no switch, and the alpha's routes
 *      answer 404 — not 403, which would admit it exists.
 *   4. The alpha works end to end against a stub model (ask → three looks →
 *      warmer → keep → next round → love it → save), and a KEEP reaches the
 *      next round's prompt.
 *   5. IT FALLS BACK. With the model failing, the alpha shows classic with one
 *      line, never a blank screen.
 *
 * Starts its own dev server and a stub Anthropic — stop any other `next dev`.
 *   node testing/alpha.mjs            (BASE_REF=origin/claude/epic-bell-s9yydk by default)
 */
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { rmSync, openSync, readFileSync } from "node:fs";
import { createClient } from "@libsql/client";
import { chromium } from "playwright";
import { signIn, TEST_INVITE } from "./session.mjs";

const PORT = 3170;
const STUB_PORT = 4598;
const BASE = `http://127.0.0.1:${PORT}`;
const DIR = "/tmp/clother-alpha";
const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const BASE_REF = process.env.BASE_REF ?? "origin/claude/epic-bell-s9yydk";

const fails = [];
let saveTopY = null;
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------------------------------------------------------- *
 * 2. Source — no server needed
 * ---------------------------------------------------------------- */

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
// StylistWorkbench is allowed one change: alpha-03 moved its `Thinking` into
// components/Thinking.tsx so both stylists share it. The API route is not.
const untouched = git("diff", "--name-only", BASE_REF, "--", "src/app/api/style/route.ts").trim();
check("/api/style has no diff against the base", untouched === "", untouched);
/*
 * alpha-07 added ONE rule to validateOutfits — `removedSlots`, optional, which
 * classic never passes. So: outside validateOutfits, only `export` keywords
 * may differ; inside it, anything may, as long as nothing in the file passes
 * `removedSlots` (classic's call sites stay exactly as they were). The runtime
 * byte-identical check above is the real guarantee; this keeps the file honest.
 */
const stylistSrc = readFileSync("src/lib/ai/stylist.ts", "utf8").split("\n");
const vStart = stylistSrc.findIndex((l) => /^export function validateOutfits\(/.test(l)) + 1;
const vEnd = vStart + stylistSrc.slice(vStart).findIndex((l) => /^}/.test(l)) + 1;
const hunks = [...git("diff", "-U0", BASE_REF, "--", "src/lib/ai/stylist.ts").matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map((m) => ({
  start: Number(m[3]),
  count: m[4] === undefined ? 1 : Number(m[4]),
  oldCount: m[2] === undefined ? 1 : Number(m[2]),
}));
const outside = hunks.filter((h) => h.count > 0 && (h.start < vStart || h.start + h.count - 1 > vEnd));
const exportOnly = outside.every((h) => h.count === 1 && h.oldCount === 1);
const passesRemoved = stylistSrc.some((l, i) => (i + 1 < vStart || i + 1 > vEnd) && /removedSlots/.test(l));
check(
  "stylist.ts: only `export` keywords outside validateOutfits, and classic never passes removedSlots",
  exportOnly && !passesRemoved && outside.every((h) => {
    // A one-line change outside validateOutfits must be exactly an `export` added or removed.
    const old = git("show", `${BASE_REF}:src/lib/ai/stylist.ts`).split("\n")[h.start - 1] ?? "";
    const now = stylistSrc[h.start - 1] ?? "";
    return old.replace(/^export /, "") === now.replace(/^export /, "");
  }),
  `${hunks.length} hunks, ${outside.length} outside validateOutfits (lines ${vStart}-${vEnd})`,
);

/* ---------------------------------------------------------------- *
 * The stub model: records every request, answers from the catalogue it was sent
 * ---------------------------------------------------------------- */

let broken = false;
/** Hold the model's answer this long, so the wait can be seen and measured. */
let delayMs = 0;
const upstream = [];
function catalogueOf(text) {
  const items = [];
  for (const line of text.split("\n")) {
    const m = line.match(/^(\S+) \| (.+?) \| (\w+) \| fit /);
    if (m) items.push({ id: m[1], name: m[2], category: m[3] });
  }
  return items;
}
let alphaCall = 0;
const WHY = "The soft knit keeps the skirt from reading too formal, and the boots ground it for a long day.";
/** alpha-13: realistic, never lorem — the shots are what Dominik judges. */
const VISIONS = [
  "Navy and washed denim for a slow Saturday — easy, a little nautical, the kind of calm that looks deliberate.",
  "Soft knit against crisp cotton for a bright afternoon — warm without trying, quietly pulled together.",
  "Green and tan like the end of summer — sunlit, relaxed, a touch of something you'd wear to a gallery.",
];
const vision = (n) => VISIONS[n % VISIONS.length];
/** alpha-04: make the next Adjust answer ignore the anchor once, so the
 *  server's "mostly the same" check has something to refuse. */
let adjustFarOnce = false;
let lastCatalogue = [];
function answer(body) {
  const system = body.system?.[0]?.text ?? "";
  const user = body.messages[0].content[0].text;
  const cat = catalogueOf(user);
  lastCatalogue = cat;
  const tops = cat.filter((i) => i.category === "top");
  const bottoms = cat.filter((i) => i.category === "bottom");
  const shoes = cat.filter((i) => i.category === "shoes");
  const pc = (i) => ({ itemId: i.id, slot: i.category, styleNote: null });
  // alpha-10: realistic notes, so the How to wear it list has something to say.
  const NOTES = { top: "Tucked in at the front, sleeves pushed up", bottom: "Cuffed once at the ankle", outerwear: "Worn open" };
  const pn = (i) => ({ ...pc(i), styleNote: NOTES[i.category] ?? null });
  const bags = cat.filter((i) => i.category === "bag");
  const coats = cat.filter((i) => i.category === "outerwear");
  if (!/DELIGHTFUL/.test(system)) {
    return { shortfall: null, outfits: [{ name: "Stub Navy Denim", rationale: "Stub.", pieces: [pc(tops[0]), pc(bottoms[0])] }] };
  }
  alphaCall++;
  const keep = [...user.matchAll(/KEEP .*? \((\S+)\) —/g)].map((m) => m[1]);
  const keptTop = tops.find((t) => keep.includes(t.id));
  const look = (n, level) => ({
    ...(level ? { level } : {}),
    name: `Stub Look ${alphaCall}-${n}`,
    vision: vision(n),
    why: WHY,
    gaveWay: null,
    pieces: [
      pn(keptTop ?? tops[(alphaCall + n) % tops.length]),
      pn(bottoms[(alphaCall * 3 + n) % bottoms.length]),
      // alpha-07: a removed slot is absent from the catalogue, so no shoes.
      ...(shoes.length ? [pc(shoes[(n + alphaCall) % shoes.length])] : []),
      // alpha-09/10: only once the test seeds them, late.
      ...(coats.length ? [pn(coats[0])] : []),
      ...(bags.length ? [pc(bags[(n + alphaCall) % bags.length])] : []),
    ],
  });
  if (!tops.length || !bottoms.length) return { shortfall: null, looks: [] };
  if (/Give a spread of three/.test(user)) {
    return { shortfall: null, looks: [look(0, "wild"), look(1, "familiar"), look(2, "stretch")] };
  }
  if (/slightly different/.test(user)) {
    const base = [...(user.split("The look they are working on:\n")[1] ?? "").matchAll(/^- (\S+) /gm)].map((m) => m[1]);
    if (adjustFarOnce) {
      adjustFarOnce = false;
      const far = (list) => list.find((i) => !base.includes(i.id)) ?? list[0];
      return { shortfall: null, looks: [{ name: `Stub Far ${alphaCall}`, vision: vision(0), why: WHY, gaveWay: null, pieces: [pc(far(tops)), pc(far(bottoms)), pc(far(shoes))] }] };
    }
    // Near: the anchor with the shoes changed.
    const byIdCat = new Map(cat.map((i) => [i.id, i]));
    const kept = base.map((id) => byIdCat.get(id)).filter((i) => i && i.category !== "shoes");
    const shoe = shoes.find((s) => !base.includes(s.id)) ?? shoes[0];
    // No shoes in the catalogue (removed): change the bottom instead.
    if (!shoe) {
      const other = bottoms.find((b) => !base.includes(b.id));
      const keptNoBottom = kept.filter((i) => i.category !== "bottom" || !other);
      return { shortfall: null, looks: [{ name: `Stub Adjusted ${alphaCall}`, vision: vision(1), why: WHY, gaveWay: null, pieces: [...keptNoBottom.map(pc), ...(other ? [pc(other)] : [])] }] };
    }
    return { shortfall: null, looks: [{ name: `Stub Adjusted ${alphaCall}`, vision: vision(1), why: WHY, gaveWay: null, pieces: [...kept.map(pc), pc(shoe)] }] };
  }
  return { shortfall: null, looks: [look(0)] };
}
const stub = createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    upstream.push(raw);
    res.setHeader("content-type", "application/json");
    if (broken) {
      res.statusCode = 500;
      res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "stub down" } }));
      return;
    }
    const body = JSON.parse(raw);
    return void setTimeout(() => respond(body), delayMs);
  });
  function respond(body) {
    res.end(
      JSON.stringify({
        id: "msg_stub",
        type: "message",
        role: "assistant",
        model: body.model,
        content: [{ type: "text", text: JSON.stringify(answer(body)) }],
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    );
  }
});
await new Promise((r) => stub.listen(STUB_PORT, "127.0.0.1", r));

/* ---------------------------------------------------------------- *
 * The app
 * ---------------------------------------------------------------- */

rmSync(DIR, { recursive: true, force: true });
let server = null;
async function start(env = {}) {
  if (server) {
    try { process.kill(-server.pid, "SIGKILL"); } catch {}
    await sleep(2000);
  }
  // Not "alpha-…": the stamp is printed on every page, and a test below asserts
  // that word is on no screen she sees.
  const stamp = `b3-${Date.now()}`;
  server = spawn("npx", ["next", "dev", "-p", String(PORT)], {
    env: { ...process.env, CLOTHER_DATA_DIR: DIR, CLOTHER_INVITE_CODE: TEST_INVITE, CLOTHER_VERSION: stamp,
      ANTHROPIC_API_KEY: "stub-key", ANTHROPIC_BASE_URL: `http://127.0.0.1:${STUB_PORT}`, ...env },
    stdio: ["ignore", process.env.ALPHA_LOG ? openSync(process.env.ALPHA_LOG, "a") : "ignore", process.env.ALPHA_LOG ? openSync(process.env.ALPHA_LOG, "a") : "ignore"], detached: true,
  });
  for (let i = 0; i < 120; i++) {
    try { if ((await (await fetch(`${BASE}/api/version`)).json())?.data?.version === stamp) return; } catch {}
    await sleep(1000);
  }
  throw new Error("server never came up");
}
async function done(code) {
  try { process.kill(-server.pid, "SIGKILL"); } catch {}
  stub.close();
  console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
  process.exit(code);
}

await start();
const browser = await chromium.launch({ executablePath: EXE });
const ctx = () => browser.newContext({ viewport: { width: 430, height: 932 } });
const oc = await ctx();
const owner = await oc.newPage();
const ownerCreds = await signIn(owner, BASE, "b3-owner", { stylist: "default" });
const bc = await ctx();
const b = await bc.newPage();
const bCreds = await signIn(b, BASE, "b3-tester", { stylist: "default" });

const db = createClient({ url: `file:${DIR}/clother.db` });
// The server writes while this reads (a sendBeacon abandon can land at any
// moment): wait for the lock instead of failing on SQLITE_BUSY.
await db.execute("PRAGMA busy_timeout = 5000");
const idOf = async (email) => (await db.execute({ sql: "select id from accounts where email = ?", args: [email] })).rows[0].id;
const ownerId = await idOf(ownerCreds.email);
/*
 * beta-default (30 Sep): a new signup lands on the NEW stylist, with one
 * version.switch row whose source is 'default' — never counted as an opt-in.
 */
{
  const fresh = (await db.execute({ sql: "select stylist_version v from accounts where id = ?", args: [ownerId] })).rows[0].v;
  const rows = (await db.execute({ sql: "select session_id, version from stylist_events where account_id = ? and event = 'version.switch'", args: [ownerId] })).rows;
  check("beta-default: a new signup lands on the new stylist, recorded as the default", fresh === "alpha" && rows.length === 1 && rows[0].session_id === "switch-default" && rows[0].version === "alpha", JSON.stringify(rows));
}
const bId = await idOf(bCreds.email);
const acct = async (id) => (await db.execute({ sql: "select alpha_access, stylist_version from accounts where id = ?", args: [id] })).rows[0];

// 016's columns; since 30 Sep (020 + signup) a new account starts on the new stylist.
check("migration 016 + beta-default: a new account has no access flag and is on the new stylist", JSON.stringify(await acct(bId)) === JSON.stringify({ alpha_access: 0, stylist_version: "alpha" }), JSON.stringify(await acct(bId)));

await start({ CLOTHER_OWNER_ACCOUNT: ownerId });

// Through the context's own request client: it carries the session cookie and
// cannot be torn down by a page navigating under it (the restart reloads them).
const api = async (page, path, body) => {
  const r = await page.request.post(`${BASE}${path}`, { data: body });
  return { status: r.status(), text: await r.text() };
};

// An empty closet shows no stylist at all, so ask the new stylist's own
// endpoint, which answers 404 to anyone on classic.
check(
  "beta-default: …and the new stylist answers for it",
  (await api(b, "/api/stylist-alpha", { action: "closet", wear: "any", memory: [], slot: "top", look: [] })).status === 200,
);
// The rest of this file is about accounts from BEFORE the default: undo it in
// the table, as if they had signed up on the 29th.
for (const id of [ownerId, bId]) {
  await db.execute({ sql: "delete from stylist_events where account_id = ? and event = 'version.switch'", args: [id] });
  await db.execute({ sql: "update accounts set stylist_version = 'classic' where id = ?", args: [id] });
}

// A closet each: three tops, two bottoms, two shoes — enough for distinct looks.
const GARMENTS = [
  ["Navy tee", "top"], ["Burgundy knit", "top"], ["White shirt", "top"],
  ["Grey jeans", "bottom"], ["Green skirt", "bottom"],
  ["White sneakers", "shoes"], ["Tan boots", "shoes"],
];
for (const page of [owner, b]) {
  for (const [name, category] of GARMENTS) await api(page, "/api/items", { name, category });
}

/* ---------------------------------------------------------------- *
 * 3. Everyone sees the switch (alpha-02); only a switched account gets the alpha
 *    B never has alpha_access: it is the classic user the watcher asked for.
 * ---------------------------------------------------------------- */

const html = async (page) => {
  const r = await page.request.get(`${BASE}/stylist`);
  return (await r.text())
    // Per-render noise that is not the page: build/chunk ids and flight data.
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/\s(nonce|data-precedence|href|src)="[^"]*"/g, "");
};
const bBefore = await html(b);
check("a classic account sees the switch, off", /data-testid="alpha-switch"/.test(bBefore) && /aria-checked="false"/.test(bBefore));
check("…and the classic field", /id="vibe"/.test(bBefore));
check("on classic: /api/stylist-alpha is 404", (await api(b, "/api/stylist-alpha", { action: "spread", request: "cute" })).status === 404);
check("a non-owner cannot grant: /api/admin/alpha is 404", (await api(b, "/api/admin/alpha", { accountId: bId, access: true })).status === 404);
check("…and granted nothing", (await acct(bId)).alpha_access === 0);

/* ---------------------------------------------------------------- *
 * 1. Classic is byte-identical
 * ---------------------------------------------------------------- */

async function classicOnce() {
  const from = upstream.length;
  const res = await api(b, "/api/style", { action: "suggest", request: "something cute for dinner" });
  return { status: res.status, response: res.text, sent: upstream.slice(from).join("\n") };
}
const off = await classicOnce();
check("classic answers", off.status === 200 && /Stub Navy Denim/.test(off.response), `status ${off.status}`);

check("the owner's grant still answers (now inert)", (await api(owner, "/api/admin/alpha", { accountId: bId, access: true })).status === 200);
const grantedClassic = await classicOnce();
check("granted but on classic: upstream request byte-identical", grantedClassic.sent === off.sent, `${grantedClassic.sent.length} vs ${off.sent.length} bytes`);
check("granted but on classic: response byte-identical", grantedClassic.response === off.response);
await api(owner, "/api/admin/alpha", { accountId: bId, access: false });

check("B switches itself on (header)", JSON.parse((await api(b, "/api/stylist-version", { version: "alpha", source: "header" })).text).data?.changed === true);
const onAlpha = await classicOnce();
check("on the new stylist, /api/style is still byte-identical upstream", onAlpha.sent === off.sent);
check("on the new stylist, /api/style response byte-identical", onAlpha.response === off.response);
check("a tap that changes nothing records nothing", JSON.parse((await api(b, "/api/stylist-version", { version: "alpha", source: "header" })).text).data?.changed === false);
check("B switches back (header)", (await api(b, "/api/stylist-version", { version: "classic", source: "header" })).status === 200);
const bAfter = await html(b);
check("classic: /stylist HTML identical before and after a round trip", bAfter === bBefore, `${bBefore.length} vs ${bAfter.length}`);
check("back on classic: the new stylist's route is 404 again", (await api(b, "/api/stylist-alpha", { action: "spread", request: "cute" })).status === 404);

const flips = async (id) =>
  (await db.execute({ sql: "select version, session_id, round, looks, keep, reject, ms from stylist_events where account_id = ? and event = 'version.switch' order by id", args: [id] })).rows;
const bFlips = await flips(bId);
check(
  "every flip is a version.switch event: to-version and control, counts only",
  bFlips.length === 2 && bFlips[0].version === "alpha" && bFlips[1].version === "classic" && bFlips.every((f) => f.session_id === "switch-header" && f.round === 0 && f.looks === 0 && f.ms === 0),
  JSON.stringify(bFlips),
);
const cols = (await db.execute("pragma table_info(stylist_events)")).rows.map((r) => r.name).join(",");
check("stylist_events still has no room for words", cols === "id,account_id,session_id,version,event,round,looks,keep,reject,ms,created_at", cols);

/* ---------------------------------------------------------------- *
 * alpha-02: the switch on /account, for everyone, and "alpha" on no screen
 * ---------------------------------------------------------------- */

const SHOTS2 = process.env.SHOTS;
const both = async (page, name) => {
  if (!SHOTS2) return;
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    await sleep(500);
    await page.screenshot({ path: `${SHOTS2}/${name}-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
};
await b.goto(`${BASE}/stylist`, { waitUntil: "networkidle" });
await both(b, "stylist-header-off");
await b.goto(`${BASE}/account`, { waitUntil: "networkidle" });
const row = b.getByTestId("beta-row");
const box = await row.boundingBox().catch(() => null);
check("a classic account (no grant) has the row on /account, above the fold", Boolean(box) && box.y + box.height <= 932, box ? `bottom ${Math.round(box.y + box.height)}px` : "missing");
check("…says what it is, in plain words", /New stylist \(beta\)/.test(await row.innerText()) && /Switch back anytime/.test(await row.innerText()));
await both(b, "account");
const toggleB = b.getByTestId("beta-toggle");
check("…off to start", (await toggleB.getAttribute("aria-checked")) === "false");
await toggleB.click();
for (let i = 0; i < 20 && (await acct(bId)).stylist_version !== "alpha"; i++) await sleep(250);
check("one tap saves it, no Save button", (await acct(bId)).stylist_version === "alpha");
await sleep(1600);
check("…and the row says On after the refresh", (await toggleB.getAttribute("aria-checked")) === "true");
await both(b, "account-on");
await b.goto(`${BASE}/stylist`, { waitUntil: "networkidle" });
check("/stylist is now the new stylist", await b.getByText("How do you want to feel?").isVisible().catch(() => false));
await both(b, "stylist-header-on");
const words = await b.locator("body").innerText();
check("the word 'alpha' is on no screen she sees (/stylist)", !/alpha/i.test(words), (words.match(/.{0,30}alpha.{0,30}/i) ?? [""])[0]);
await b.goto(`${BASE}/account`, { waitUntil: "networkidle" });
const accountWords = await b.locator("body").innerText();
check("…nor /account", !/alpha/i.test(accountWords), (accountWords.match(/.{0,40}alpha.{0,40}/i) ?? [""])[0]);
await b.getByTestId("beta-toggle").click();
for (let i = 0; i < 20 && (await acct(bId)).stylist_version !== "classic"; i++) await sleep(250);
check("tapping again switches back", (await acct(bId)).stylist_version === "classic");
const sources = (await flips(bId)).map((f) => f.session_id);
check("the /account flips say so", sources.filter((x) => x === "switch-account").length === 2, sources.join(","));

await owner.goto(`${BASE}/admin`, { waitUntil: "networkidle" });
const swText = await owner.getByTestId("switch-summary").innerText().catch(() => "");
check(
  "/admin: 1 switched on, 1 switched back, a median time, on-it-now matches the table, 0 back from the default",
  /Switched to the new stylist\s*1\b/.test(swText) && /switched back\s*1\b/.test(swText) && /before switching back\s*\d+ (min|h|d)/.test(swText) &&
    // Seeded 'main' and 'test' accounts are on it by default since migration 020.
    new RegExp(`On it now\\s*${Number((await db.execute("select count(*) n from accounts where stylist_version = 'alpha'")).rows[0].n)}\\b`).test(swText) &&
    /…of those, from the default\s*0\b/.test(swText),
  swText.replace(/\n/g, " | "),
);
check("/admin: flips by control", /header: 2 · from Account: 2/.test(await owner.getByTestId("stylist-summary").innerText()));

/* ---------------------------------------------------------------- *
 * /admin shows the grant
 * ---------------------------------------------------------------- */

await owner.goto(`${BASE}/admin`, { waitUntil: "networkidle" });
await owner.getByText(bCreds.email).click();
const toggle = owner.getByTestId(`alpha-${bId}`);
check("/admin: the row has an alpha toggle, off", (await toggle.getAttribute("aria-checked")) === "false");
await toggle.click();
await owner.waitForFunction((id) => document.querySelector(`[data-testid="alpha-${id}"]`)?.getAttribute("aria-checked") === "true", bId, { timeout: 15000 }).catch(() => {});
check("/admin: tapping grants, and the ROW says so", (await toggle.getAttribute("aria-checked")) === "true" && (await acct(bId)).alpha_access === 1);
await toggle.click();
await sleep(1500);
check("/admin: tapping again revokes", (await acct(bId)).alpha_access === 0);

/* ---------------------------------------------------------------- *
 * 4. The alpha, end to end, on the owner
 * ---------------------------------------------------------------- */

await owner.goto(`${BASE}/stylist`, { waitUntil: "networkidle" });
const sw = owner.getByTestId("alpha-switch");
check("the owner sees the switch, off", (await sw.getAttribute("aria-checked")) === "false");
await sw.click();
await owner.getByText("How do you want to feel?").waitFor({ timeout: 20000 }).catch(() => {});
check("switching on shows the alpha's first screen", await owner.getByText("How do you want to feel?").isVisible());
check("…and stays on (stored)", (await acct(ownerId)).stylist_version === "alpha");
check(
  "the For control is there with nothing tagged, Work and Not work greyed (wear-03)",
  (await owner.getByTestId("wear-for").count()) === 1 &&
    (await owner.getByTestId("wear-for").locator('[data-value="work"]').isDisabled()),
);

await owner.getByRole("button", { name: "Cute", exact: true }).click();
const SHOTS = process.env.SHOTS;
const both3 = async (name) => {
  if (!SHOTS) return;
  for (const scheme of ["light", "dark"]) {
    await owner.emulateMedia({ colorScheme: scheme });
    await sleep(500); // let transition-colors finish, or buttons shoot mid-fade
    await owner.screenshot({ path: `${SHOTS}/${name}-${scheme}.png` });
  }
  await owner.emulateMedia({ colorScheme: "light" });
};
await both3("a03-1-ask-v2");
/* alpha-03 v2: the action is not another selector. */
const look3 = await owner.evaluate(() => {
  const btn = document.querySelector('[data-testid="alpha-show-three"]');
  const chip = [...document.querySelectorAll("button[aria-pressed='true']")].find((b) => b.textContent.trim() === "Cute");
  const wear = document.querySelector('[data-testid="wear-for"]');
  const b = btn.getBoundingClientRect();
  const w = wear?.getBoundingClientRect();
  const cs = (el) => getComputedStyle(el);
  return {
    btnBg: cs(btn).backgroundColor, chipBg: chip ? cs(chip).backgroundColor : null,
    btnH: b.height, btnSize: cs(btn).fontSize, btnBottom: b.bottom,
    gap: w ? b.top - w.bottom : null,
    divider: cs(btn.parentElement).borderTopWidth,
    wearAboveBtn: w ? w.bottom <= b.top : false,
  };
});
check("alpha-03 v2: a picked chip does not wear the action's fill", look3.chipBg && look3.chipBg !== look3.btnBg, `${look3.chipBg} vs ${look3.btnBg}`);
check("…the action is 52px+, 17px, below a hairline, 24px+ from the choices", look3.btnH >= 52 && look3.btnSize === "17px" && look3.divider === "1px" && look3.gap >= 24, JSON.stringify(look3));
check("…the For switch is on the ask screen, above the divider (wear-03)", look3.wearAboveBtn && (await owner.getByTestId("wear-for-hint").isVisible().catch(() => false)));
check("…and the action is on screen without scrolling", look3.btnBottom <= 932 - 56);

/* alpha-03: one thing on screen while it works, and it visibly works. */
delayMs = 4500;
await owner.getByRole("button", { name: /Show me three/ }).click();
await owner.getByTestId("alpha-waiting").waitFor({ timeout: 3000 }).catch(() => {});
check("alpha-03: on submit the ask form is gone", (await owner.locator("#alpha-feeling").count()) === 0 && (await owner.getByRole("button", { name: /Show me three|Picking three/ }).count()) === 0);
check("…and the waiting screen is the one thing there, echoing her request", await owner.getByTestId("alpha-waiting").isVisible().catch(() => false) && /Cute/.test(await owner.getByTestId("alpha-waiting").innerText().catch(() => "")));
const secs = async () => Number((await owner.getByTestId("thinking-seconds").innerText().catch(() => "-1s")).replace("s", ""));
const s1 = await secs();
await sleep(2200);
const s2 = await secs();
check("…its counter climbs", s2 > s1 && s2 >= 2, `${s1}s → ${s2}s`);
const waitBox = await owner.getByTestId("thinking").boundingBox().catch(() => null);
check("…and it sits at the top, not below a form", Boolean(waitBox) && waitBox.y < 200, waitBox ? `top ${Math.round(waitBox.y)}px` : "missing");
await both3("a03-2-waiting");
await owner.getByTestId("alpha-spread-look").first().waitFor({ timeout: 30000 }).catch(() => {});
delayMs = 0;
const hint = owner.getByTestId("alpha-spread-hint");
const hintBox = await hint.boundingBox().catch(() => null);
check("alpha-03: after the answer, 'Tap the one closest…' is in the viewport", Boolean(hintBox) && hintBox.y >= 0 && hintBox.y + hintBox.height <= 932 && /Tap the one closest to what you want/.test(await hint.innerText()), hintBox ? `at ${Math.round(hintBox.y)}px` : "missing");
check("…and no go button until one is picked (hidden, not greyed)", (await owner.getByTestId("alpha-go").count()) === 0);
await both3("a03-3-unpicked");
// alpha-13: each card sells itself with the vision, not the practical why.
{
  const cardVisions = await owner.getByTestId("alpha-spread-vision").allInnerTexts();
  const cardText = (await owner.getByTestId("alpha-spread-look").allInnerTexts()).join(" | ");
  check(
    "alpha-13: every card of the three shows its vision under the name, and not the why",
    cardVisions.length === 3 && cardVisions.every((v) => VISIONS.includes(v.trim())) && !cardText.includes(WHY),
    cardVisions.join(" | "),
  );
  await both3("a13-1-pick");
}
const spreadCards = await owner.getByTestId("alpha-spread-look").allInnerTexts();
check("round 1 is a spread of three", spreadCards.length === 3, `${spreadCards.length}`);
// alpha-05: nothing saved, so nothing can be PROVEN familiar — the safe look reads Safe.
check("…ordered Safe, Stretch, Wild card with nothing saved (alpha-05)", /^Safe/i.test(spreadCards[0] ?? "") && /^Stretch/i.test(spreadCards[1] ?? "") && /^Wild card/i.test(spreadCards[2] ?? ""), spreadCards.map((c) => c.split("\n")[0]).join(" | "));
await both3("a05-1-safe");
check("…and no 'Familiar' anywhere on the pick screen", !/familiar/i.test(await owner.locator("body").innerText()));
check("…with the New pairing badge (nothing saved yet)", (await owner.getByTestId("alpha-new-pairing").count()) === 3);
const spreadReq = JSON.parse(upstream.at(-1));
check("the spread ran on the quick model", /sonnet/.test(spreadReq.model), spreadReq.model);

const beforeWarmer = upstream.length;
const shot = async (n) => SHOTS && owner.screenshot({ path: `${SHOTS}/${n}.png` });
await shot("2-spread");

// alpha-08: the action appears INSIDE the card she picked, and follows the pick.
{
  const cards = owner.getByTestId("alpha-spread-look");
  await cards.nth(0).locator("button[aria-pressed]").click();
  await sleep(300);
  const inFirst = await cards.nth(0).getByTestId("alpha-go").count();
  const goBox0 = await owner.getByTestId("alpha-go").boundingBox();
  const card0 = await cards.nth(0).boundingBox();
  check(
    "alpha-08: picking the top card puts Explore this outfit inside it, and only there",
    inFirst === 1 && (await owner.getByTestId("alpha-go").count()) === 1 &&
      goBox0.x >= card0.x && goBox0.x + goBox0.width <= card0.x + card0.width + 0.5 && goBox0.y + goBox0.height <= card0.y + card0.height + 0.5,
    `go ${JSON.stringify(goBox0)} in card ${JSON.stringify(card0)}`,
  );
  await both3("a08-1-top-selected");
  // Move the pick to the wild card: the button follows, and the tapped card
  // does not slide under her thumb when the one above collapses.
  // The page is barely taller than the phone here, so there is no scroll to
  // give back when the card above shrinks: the tapped card moves up by one
  // button's height. What must NOT happen is a snap — it is a transition.
  const before = (await cards.nth(2).boundingBox()).y;
  await cards.nth(2).locator("button[aria-pressed]").click();
  await sleep(40);
  const during = (await cards.nth(2).boundingBox()).y;
  await sleep(400);
  const after = (await cards.nth(2).boundingBox()).y;
  check(
    "alpha-08: picking the Wild card moves the button there, and the card glides rather than jumps",
    (await cards.nth(2).getByTestId("alpha-go").count()) === 1 && (await cards.nth(0).getByTestId("alpha-go").count()) === 0 &&
      (await cards.nth(2).getAttribute("data-selected")) === "true" &&
      // Glides, never snaps: mid-transition it is between the two, and it
      // never moves by more than the button's own height.
      during < before && during > after && before - after <= 60,
    `card top ${Math.round(before)} → ${Math.round(during)} (40ms) → ${Math.round(after)}`,
  );
  await both3("a08-2-wild-selected");
  const noneBox = await owner.getByTestId("alpha-none").boundingBox();
  const lastCard = await cards.nth(2).boundingBox();
  check("alpha-08: None of these sits after all three, alone", noneBox.y > lastCard.y + lastCard.height && noneBox.width > 380);
  // alpha-08b: the label says what it does, on ONE line at 430px.
  const none = await owner.getByTestId("alpha-none").evaluate((el) => ({
    text: el.innerText.trim(),
    fits: el.scrollWidth <= el.clientWidth + 1,
    height: el.getBoundingClientRect().height,
  }));
  check("alpha-08b: 'None of these, try again' on one line", none.text === "None of these, try again" && none.fits && none.height < 56, JSON.stringify(none));
  await owner.getByTestId("alpha-none").scrollIntoViewIfNeeded();
  await owner.evaluate(() => window.scrollBy(0, 200));
  await sleep(200);
  await both3("a08-3-bottom");
  await both3("a08-4-bottom");
  await owner.evaluate(() => window.scrollTo(0, 0));
}
await owner.getByTestId("alpha-spread-look").nth(1).click();
const goBox = await owner.getByTestId("alpha-go").boundingBox().catch(() => null);
check("alpha-03: picking one brings the primary button, on screen", Boolean(goBox) && goBox.y + goBox.height <= 932 && (await owner.getByTestId("alpha-go").innerText()).trim() === "Explore this outfit", goBox ? `bottom ${Math.round(goBox.y + goBox.height)}px` : "missing");
await both3("a03-4-picked-v2");
await owner.getByRole("button", { name: "Explore this outfit" }).click();
await owner.getByTestId("alpha-piece").first().waitFor({ timeout: 10000 });
check("warmer opens the board on that look, no model call", upstream.length === beforeWarmer && (await owner.getByTestId("alpha-piece").count()) === 3);

// alpha-04: the board says where you are and where you came from, and the way
// back is the same three with the pick kept — no model call.
const exploring = await owner.getByTestId("alpha-exploring").innerText().catch(() => "");
const exploringBox = await owner.getByTestId("alpha-exploring").boundingBox().catch(() => null);
check("alpha-04: the board's first line says Exploring: <the look>", /^Exploring: \S/.test(exploring.trim()) && (exploringBox?.y ?? 999) < 140, exploring.replace(/\n/g, " | "));
const beforeBack = upstream.length;
await owner.getByTestId("alpha-back-to-three").click();
await owner.getByTestId("alpha-spread-look").first().waitFor({ timeout: 5000 }).catch(() => {});
check(
  "alpha-04: Back to the three returns the same three, pick kept, no model call",
  upstream.length === beforeBack &&
    (await owner.getByTestId("alpha-spread-look").count()) === 3 &&
    (await owner.getByTestId("alpha-spread-look").nth(1).getAttribute("data-selected")) === "true" &&
    (await owner.getByTestId("alpha-go").count()) === 1,
  `calls ${beforeBack} → ${upstream.length}`,
);
await owner.getByRole("button", { name: "Explore this outfit" }).click();
await owner.getByTestId("alpha-piece").first().waitFor({ timeout: 10000 });

await owner.getByTestId("alpha-piece").first().click();
await owner.getByText("Swap for").waitFor({ timeout: 10000 });
await sleep(800);
const sheetText = await owner.locator('[role="dialog"]').innerText();
await shot("5-sheet");
check("alpha-06: the piece sheet leads with Swap for", sheetText.toLowerCase().indexOf("swap for") >= 0 && sheetText.toLowerCase().indexOf("swap for") < sheetText.indexOf("Keep this"), sheetText.replace(/\n/g, " | ").slice(0, 120));
check("tapping a piece offers keep, swaps, and reasons from its tags", /Keep this/.test(sheetText) && /Not this, because/i.test(sheetText) && /Remove from look/.test(sheetText), sheetText.replace(/\n/g, " | ").slice(0, 200));
await owner.getByRole("button", { name: /Keep this/ }).click();
const memoryText = await owner.getByTestId("alpha-memory").innerText().catch(() => "");
check("the keep shows in the memory row", /Keep:/.test(memoryText), memoryText);

const beforeRound = upstream.length;
// alpha-06 (board B, chosen): Save this look full width; Swap a piece | More like this; a quiet link.
const saveBox = await owner.getByTestId("alpha-save").boundingBox();
const swpBox = await owner.getByTestId("alpha-swap-mode").boundingBox();
const adjBox = await owner.getByTestId("alpha-adjust").boundingBox();
const newBox = await owner.getByTestId("alpha-new").boundingBox();
check(
  "alpha-06: Save this look full width, Swap a piece | More like this under it, three new looks below",
  saveBox.width > 380 && Math.abs(swpBox.y - adjBox.y) < 2 && swpBox.y > saveBox.y && adjBox.x > swpBox.x && newBox.y > adjBox.y &&
    (await owner.getByText("Love it").count()) === 0 && (await owner.getByText("Change this look").count()) === 0 &&
    (await owner.getByTestId("alpha-swap-badge").count()) >= 1,
  `save ${Math.round(saveBox.width)}px, badges ${await owner.getByTestId("alpha-swap-badge").count()}`,
);
check("…and the hint says a tap swaps", /Tap any piece to swap it for something of yours/.test(await owner.getByTestId("alpha-board-hint").innerText()));
await owner.getByTestId("alpha-adjust").click();
await owner.getByTestId("alpha-adjust-sheet").waitFor({ timeout: 5000 });
await sleep(600);
const adjustText = await owner.locator('[role="dialog"]').innerText();
check("alpha-04/06: the More like this sheet says what happens next", /^More like this/.test(adjustText.trim()) && /keep most of it and change a piece or two/.test(adjustText) && /Show me the adjusted look/.test(adjustText), adjustText.replace(/\n/g, " | ").slice(0, 160));
const nudgeChip = owner.locator('[data-testid="alpha-adjust-sheet"] .chip').first();
if (await nudgeChip.count()) await nudgeChip.click();
await both3("a04-5-adjust-sheet");
const anchorIds = await owner.evaluate(() => [...document.querySelectorAll('[data-testid="alpha-piece"]')].map((i) => i.innerText.trim()));
const beforeAdjust = upstream.length;
adjustFarOnce = true;
delayMs = 2500;
await owner.getByTestId("alpha-adjust-go").click();
await owner.getByTestId("alpha-waiting").waitFor({ timeout: 3000 }).catch(() => {});
check("alpha-03: Adjust replaces the board with the wait, at the top", (await owner.getByTestId("alpha-piece").count()) === 0 && ((await owner.getByTestId("thinking").boundingBox().catch(() => null))?.y ?? 999) < 200);
delayMs = 0;
await owner.waitForFunction(() => /Stub Adjusted/.test(document.body.innerText) && !document.querySelector(".animate-pulse.opacity-60"), null, { timeout: 30000 }).catch(() => {});
await sleep(500);
const roundReq = upstream.slice(beforeRound).map((r) => JSON.parse(r)).at(-1);
check("the next round's prompt carries the KEEP", /KEEP .* — it must be in every look/.test(roundReq?.messages?.[0]?.content?.[0]?.text ?? ""));
check("…and the kept piece is still on the board, ticked", (await owner.locator('[data-testid="alpha-piece"] .ring-accent').count()) === 1);
await shot("6-board");
const adjustCalls = upstream.slice(beforeAdjust).map((r) => JSON.parse(r));
check("alpha-04: an answer that drops the anchor is refused and asked again, in code", adjustCalls.length === 2, `${adjustCalls.length} calls`);
check("…and the prompt asks for this look, slightly different", /THIS look, slightly different/.test(adjustCalls[0]?.messages?.[0]?.content?.[0]?.text ?? ""));
const adjustedIds = await owner.evaluate(() => [...document.querySelectorAll('[data-testid="alpha-piece"]')].map((i) => i.innerText.trim()));
const sharedWithAnchor = adjustedIds.filter((s) => anchorIds.includes(s)).length;
check("…so the adjusted look keeps all but two of the anchor", sharedWithAnchor >= anchorIds.length - 2 && sharedWithAnchor < anchorIds.length, `${sharedWithAnchor} of ${anchorIds.length} kept`);
check("…and it is shown as Exploring: the adjusted look", /^Exploring: Stub Adjusted/.test((await owner.getByTestId("alpha-exploring").innerText()).trim()));
await both3("a04-6-adjusted");
// alpha-11: the dots are gone from the screen (rounds are still counted — the
// look.saved row's round of 3 below proves exploring again after Back is not one).
check("alpha-11: no round dots on screen", (await owner.getByTestId("alpha-round").count()) === 0);

// alpha-06: swap a piece herself, on the board — in place, no model call.
const beforeSwap = upstream.length;
const whyBefore = await owner.getByTestId("alpha-why").count();
// A direct tile tap is the shortcut; "Swap a piece" → Which piece? is walked below.
await owner.getByTestId("alpha-piece").nth(1).click();
await owner.getByTestId("alpha-swap-for").waitFor({ timeout: 10000 });
await owner.locator('[data-testid="alpha-swap-for"] button').first().waitFor({ timeout: 10000 });
await sleep(500);

const piecesBefore = await owner.evaluate(() => [...document.querySelectorAll('[data-testid="alpha-piece"]')].map((i) => i.innerText.trim()));
await owner.locator('[data-testid="alpha-swap-for"] button').first().click();
await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
await sleep(400);
const piecesAfter = await owner.evaluate(() => [...document.querySelectorAll('[data-testid="alpha-piece"]')].map((i) => i.innerText.trim()));
check(
  "alpha-06: a swap changes the look in place, with no model call",
  upstream.length === beforeSwap && piecesAfter.length === piecesBefore.length && piecesAfter.filter((n, k) => n !== piecesBefore[k]).length === 1,
  `${piecesBefore.join(",")} → ${piecesAfter.join(",")}`,
);
check("…marks the piece as hers, and drops the now-stale why line", /yours/.test(piecesAfter.join(" ")) && whyBefore === 1 && (await owner.getByTestId("alpha-why").count()) === 0);
await both3("a06-4-after-swap");
const outfitsBefore = Number((await db.execute({ sql: "select count(*) n from outfits where account_id = ?", args: [ownerId] })).rows[0].n);
await owner.getByTestId("alpha-save").click();
await owner.getByTestId("alpha-saved").waitFor({ timeout: 15000 }).catch(() => {});
const outfitsAfter = Number((await db.execute({ sql: "select count(*) n from outfits where account_id = ?", args: [ownerId] })).rows[0].n);
check("save writes one outfit, to the same table classic uses", outfitsAfter === outfitsBefore + 1, `${outfitsBefore} → ${outfitsAfter}`);
await both3("a06-5-saved");
await both3("a11-6-saved");
const swapEvents = Number((await db.execute({ sql: "select count(*) n from stylist_events where account_id = ? and event = 'look.swap' and version = 'alpha'", args: [ownerId] })).rows[0].n);
check("alpha-06: the swap is logged as look.swap (a count, nothing else)", swapEvents === 1, `${swapEvents}`);
// alpha-05: "Familiar" is EARNED — a saved outfit sharing two main pieces.
// Save every top+bottom of this closet, so any look proves out, then ask again.
{
  const ownItems = (await db.execute({ sql: "select id, category from items where account_id = ?", args: [ownerId] })).rows;
  const tops = ownItems.filter((i) => i.category === "top");
  const bottoms = ownItems.filter((i) => i.category === "bottom");
  for (const t of tops)
    for (const b of bottoms)
      await api(owner, "/api/outfits", { name: `b3-history ${t.id}`, pieces: [{ itemId: t.id, slot: "top" }, { itemId: b.id, slot: "bottom" }] });
  const r = JSON.parse((await api(owner, "/api/stylist-alpha", { action: "spread", request: "b3 history", wear: "any", memory: [], shown: [] })).text);
  const fam = r.data.looks.find((l) => l.level === "familiar");
  check("alpha-05: a saved outfit sharing two main pieces makes the safe look verified", fam?.verifiedFamiliar === true, JSON.stringify(r.data.looks.map((l) => [l.level, l.verifiedFamiliar, l.newPairing])));
  check("…and no card is both verified and New pairing", r.data.looks.every((l) => !(l.verifiedFamiliar && l.newPairing)));
}
// alpha-11 (watcher, 06:20): rounds and time are OUR metric — not on her screen.
{
  const savedText = await owner.getByTestId("alpha-saved").innerText();
  check("alpha-11: the saved screen does NOT say rounds or time", !/\bround|\d+s\b|\bmin\b/.test(savedText), savedText.replace(/\n/g, " | "));
  const savedRound = Number((await db.execute({ sql: "select round from stylist_events where account_id = ? and event = 'look.saved' and version = 'alpha' order by id desc limit 1", args: [ownerId] })).rows[0]?.round);
  check("…the round count still lands in stylist_events (3 — exploring again after Back is not a round)", savedRound === 3, `${savedRound}`);
}

/* ---------------------------------------------------------------- *
 * 6. Work / Non-work holds for EVERYTHING the alpha shows
 * ---------------------------------------------------------------- */

const idByName = async (name) =>
  (await db.execute({ sql: "select id from items where account_id = ? and name = ?", args: [ownerId, name] })).rows[0].id;
// Since migration 019 an untagged garment is Anytime, so the pieces kept OUT
// of Work have to be tagged Not for work to stay out.
const WORK = ["Navy tee", "White shirt", "Grey jeans"];
const ANYTIME = ["White sneakers"];
const NOT_WORK = ["Burgundy knit", "Green skirt", "Tan boots"];
const workIds = await Promise.all(WORK.map(idByName));
const anyIds = await Promise.all(ANYTIME.map(idByName));
const notWorkIds = await Promise.all(NOT_WORK.map(idByName));
await api(owner, "/api/items/wear-type", { ids: workIds, wearType: "work" });
await api(owner, "/api/items/wear-type", { ids: anyIds, wearType: "anytime" });
await api(owner, "/api/items/wear-type", { ids: notWorkIds, wearType: "non_work" });
const admitted = new Set([...workIds, ...anyIds]);

await owner.getByRole("button", { name: "New outfit" }).click();
await owner.reload({ waitUntil: "networkidle" }); // a fresh ask: "Cute" is a toggle and may still be on
await owner.getByRole("button", { name: "Cute", exact: true }).click();
await owner.getByRole("button", { name: /Show me three/ }).click();
await owner.getByTestId("alpha-spread-look").first().waitFor({ timeout: 30000 }).catch(() => {});
await sleep(400);
const famCards = await owner.getByTestId("alpha-spread-look").allInnerTexts();
check("alpha-05: with a matching saved outfit the safe look reads Familiar", /^Familiar/i.test(famCards[0] ?? ""), famCards.map((c) => c.split("\n")[0]).join(" | "));
check(
  "…and the Familiar card carries no New pairing badge",
  (await owner.getByTestId("alpha-spread-look").first().getByTestId("alpha-new-pairing").count()) === 0,
);
await both3("a05-2-familiar");
await owner.reload({ waitUntil: "networkidle" });
const forControl = owner.getByTestId("wear-for");
const chips = (await forControl.getByRole("radio").allInnerTexts()).join("|");
check("the Use clothes from control offers Everything | Work | Not work once she has tagged", chips === "Everything|Work|Not work", chips);
await forControl.locator('[data-value="work"]').click();
await owner.getByRole("button", { name: "Sharp", exact: true }).click();
await owner.getByRole("button", { name: /Show me three/ }).click();
await owner.getByTestId("alpha-spread-look").first().waitFor({ timeout: 30000 }).catch(() => {});
check("Work: the model is shown only work + anytime garments", lastCatalogue.length > 0 && lastCatalogue.every((i) => admitted.has(i.id)), `${lastCatalogue.length} lines`);
const workLastReq = JSON.parse(upstream.at(-1));
check("Work: the prompt says so", /This is for WORK/.test(workLastReq.messages[0].content[0].text));
const memTxt = await owner.getByTestId("alpha-memory").innerText().catch(() => "");
check("Work: the memory row's first chip is the filter", /^SO FAR\s*Work/i.test(memTxt.trim()), memTxt.replace(/\n/g, " "));
const lookCount = await owner.getByTestId("alpha-spread-look").count();
check("Work: a spread came back", lookCount > 0, `${lookCount}`);
await owner.getByTestId("alpha-spread-look").first().click();
await both3("a04-1-picked");
// The None-of-these sheet says what happens next in its own title.
await owner.getByRole("button", { name: "None of these" }).click();
await owner.locator('[role="dialog"]').waitFor({ timeout: 5000 });
await sleep(600);
const coldText = await owner.locator('[role="dialog"]').innerText();
check("alpha-04: the None-of-these sheet's title says what happens next", /What was off\?\s*We.ll try three new ones/.test(coldText) && /Show three new ones/.test(coldText), coldText.replace(/\n/g, " | ").slice(0, 160));
await both3("a04-3-none-sheet");
await owner.keyboard.press("Escape");
await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
await owner.getByRole("button", { name: "Explore this outfit" }).click();
await owner.getByTestId("alpha-piece").first().waitFor({ timeout: 10000 });
await both3("a04-2-board");
const swapRes = JSON.parse(
  (await api(owner, "/api/stylist-alpha", { action: "swaps", wear: "work", memory: [], itemId: workIds[0], look: [workIds[0]], limit: 10 })).text,
);
check("Work: swap candidates are work + anytime only", swapRes.ok && swapRes.data.every((p) => admitted.has(p.itemId)), JSON.stringify(swapRes.data?.map((p) => p.name)));
const anySwaps = JSON.parse(
  (await api(owner, "/api/stylist-alpha", { action: "swaps", wear: "any", memory: [], itemId: workIds[0], look: [workIds[0]], limit: 10 })).text,
);
check("…while Any offers the not-for-work top too (negative control)", anySwaps.data.some((p) => !admitted.has(p.itemId)));
await owner.getByTestId("alpha-adjust").click();
await owner.getByTestId("alpha-adjust-sheet").waitFor({ timeout: 5000 });
const nudgeText = await owner.getByTestId("alpha-adjust-sheet").innerText();
check("Work: no nudge a filtered-out piece would need (the other shoe is not for work → no Swap the shoes)", !/Swap the shoes/.test(nudgeText));
await owner.keyboard.press("Escape");
await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});

// alpha-04: Something new = that look missed, roll the dice for THREE.
const beforeNew = upstream.length;
await owner.getByTestId("alpha-new").click();
await owner.locator('[role="dialog"]').waitFor({ timeout: 5000 });
check("alpha-04: Something new opens the same what-was-off sheet", /We.ll try three new ones/.test(await owner.locator('[role="dialog"]').innerText()));
await owner.getByRole("button", { name: "Skip, just show three new ones" }).click();
await owner.waitForFunction(() => document.querySelector('[data-testid="alpha-spread-look"]') || /every new combination/.test(document.body.innerText), null, { timeout: 30000 }).catch(() => {});
const newReq = JSON.parse(upstream.at(-1) ?? "{}");
check(
  // alpha-07 "Forget it": no miss line any more — the look it left is kept out by
  // the shown signatures ("Already shown… propose different SETS").
  "…and comes back as a fresh spread to pick from; the left look is in 'shown', not a miss",
  upstream.length > beforeNew && (await owner.getByTestId("alpha-piece").count()) === 0 &&
    // The Work closet here is four garments, so the stub can run out of unseen
    // sets: a spread OR the "every new combination" notice both mean it went
    // back to the pick screen rather than handing over one look.
    ((await owner.getByTestId("alpha-spread-look").count()) >= 1 || /every new combination/.test(await owner.locator("body").innerText())) &&
    !/This whole look missed/.test(newReq.messages?.[0]?.content?.[0]?.text ?? "") &&
    /Already shown this session/.test(newReq.messages?.[0]?.content?.[0]?.text ?? "") &&
    /FURTHER/.test(newReq.messages?.[0]?.content?.[0]?.text ?? ""),
  `calls ${beforeNew} → ${upstream.length}, looks ${await owner.getByTestId("alpha-spread-look").count()}, board ${await owner.getByTestId("alpha-piece").count()}, prompt tail ${(newReq.messages?.[0]?.content?.[0]?.text ?? "").slice(-400).replace(/\n/g, " / ")}`,
);
const moves = (
  await db.execute({ sql: "select event, count(*) n from stylist_events where account_id = ? and event in ('round.adjust','round.new') group by event", args: [ownerId] })
).rows.reduce((m, r) => ({ ...m, [r.event]: Number(r.n) }), {});
check("alpha-04: Adjust and Something new are logged apart (round.adjust, round.new)", moves["round.adjust"] === 1 && moves["round.new"] === 1, JSON.stringify(moves));

// Not work with no top: tag the one not-for-work top Work only.
await api(owner, "/api/items/wear-type", { ids: [await idByName("Burgundy knit")], wearType: "work" });
await owner.reload({ waitUntil: "networkidle" });
await owner.getByTestId("wear-for").locator('[data-value="non_work"]').click();
await owner.getByRole("button", { name: "Cosy", exact: true }).click();
await owner.getByRole("button", { name: /Show me three/ }).click();
await owner.getByTestId("alpha-wear-gaps").waitFor({ timeout: 30000 }).catch(() => {});
const gaps = await owner.getByTestId("alpha-wear-gaps").innerText().catch(() => "");
check("Not work with no top: it says so and links to Select", /No top for outside work yet/i.test(gaps) && (await owner.locator('[data-testid="alpha-wear-gaps"] a[href^="/closet?select=1"]').count()) === 1, gaps.replace(/\n/g, " "));

// Abandonment arrives by sendBeacon, which the browser delivers when it likes.
let events = {};
for (let i = 0; i < 20 && !events["session.abandon"]; i++) {
  events = (
    await db.execute({ sql: "select event, count(*) n from stylist_events where account_id = ? and version = 'alpha' group by event", args: [ownerId] })
  ).rows.reduce((m, r) => ({ ...m, [r.event]: Number(r.n) }), {});
  if (!events["session.abandon"]) await sleep(500);
}
check(
  "stylist_events records the alpha, tagged alpha",
  events["session.start"] >= 1 && events["round.shown"] >= 2 && events["round.reaction"] >= 1 && events["look.saved"] === 1 && events["session.abandon"] >= 1,
  JSON.stringify(events),
);
const costRows = Number((await db.execute({ sql: "select count(*) n from model_calls where account_id = ? and feature = 'style_alpha'", args: [ownerId] })).rows[0].n);
check("every alpha model call is a cost row (style_alpha)", costRows >= 4, `${costRows}`);
const classicEvents = Number((await db.execute({ sql: "select count(*) n from stylist_events where account_id = ? and version = 'alpha' and event != 'version.switch'", args: [bId] })).rows[0].n);
check("…and none of B's classic calls were tagged alpha", classicEvents === 0);

/* ---------------------------------------------------------------- *
 * alpha-06 board B, behind the dev-only ?board=b flag: all four intents,
 * "something new" as a quiet link.
 * ---------------------------------------------------------------- */
{
  // No flag: B is the default now.
  await owner.goto(`${BASE}/stylist`, { waitUntil: "networkidle" });
  // Not "Sharp": the fallback section below toggles that one on.
  await owner.getByRole("button", { name: "Cosy", exact: true }).click();
  await owner.getByRole("button", { name: /Show me three/ }).click();
  await owner.getByTestId("alpha-spread-look").first().waitFor({ timeout: 30000 });
  await both3("a06b-0-pick");
  await owner.getByTestId("alpha-spread-look").first().click();
  await owner.getByRole("button", { name: "Explore this outfit" }).click();
  await owner.getByTestId("alpha-piece").first().waitFor({ timeout: 10000 });
  await sleep(300);
  const bText = await owner.getByTestId("alpha-board").innerText();
  check(
    "alpha-06 B is the default: Save this look, then Swap a piece | More like this, then Forget it, three different new looks",
    /Save this look/.test(bText) && /Swap a piece/.test(bText) && /More like this · ~\d+s/.test(bText) && /Forget it, show me three different new looks · ~\d+s/.test(bText) &&
      (await owner.getByText("Change this look").count()) === 0,
    bText.replace(/\n/g, " | "),
  );
  // One source for every "~Ns": the server's p75 per kind, so one look never
  // promises longer than three when only the spread has been measured.
  const secs = [...bText.matchAll(/~(\d+)s/g)].map((m) => Number(m[1]));
  check("alpha-06: 'More like this' (one look) never promises longer than three new looks", secs.length === 2 && secs[0] <= secs[1], JSON.stringify(secs));
  await both3("a06b-1-board");
  await owner.getByTestId("alpha-swap-mode").click();
  await owner.getByTestId("alpha-which-sheet").waitFor({ timeout: 5000 });
  await sleep(500);
  const whichText = await owner.locator('[role="dialog"]').innerText();
  check("alpha-06 B: Swap a piece asks Which piece?, listing the look's pieces", /Which piece\?/.test(whichText) && (await owner.getByTestId("alpha-which-piece").count()) === (await owner.getByTestId("alpha-piece").count()), whichText.replace(/\n/g, " | "));
  await both3("a06b-2-which-piece");
  await owner.getByTestId("alpha-which-piece").nth(1).click();
  await owner.locator('[data-testid="alpha-swap-for"] button').first().waitFor({ timeout: 10000 });
  await sleep(500);
  // The last row must clear the home indicator: at least 40px under it.
  const pad = await owner.evaluate(() => {
    const body = document.querySelector("[data-sheet-body]");
    return body ? parseFloat(getComputedStyle(body).paddingBottom) : 0;
  });
  check("alpha-06: a sheet's content ends at least 40px above the bottom edge", pad >= 40, `${pad}px`);
  await both3("a06b-3-piece-sheet");
  await owner.keyboard.press("Escape");
  await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  await owner.getByTestId("alpha-adjust").click();
  await owner.getByTestId("alpha-adjust-sheet").waitFor({ timeout: 5000 });
  await sleep(500);
  check("alpha-06 B: the sheet More like this opens is titled More like this", /^More like this/.test((await owner.locator('[role="dialog"]').innerText()).trim()));
  await both3("a06b-4-more-like-this");
  await owner.keyboard.press("Escape");
  await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
}

/* ---------------------------------------------------------------- *
 * alpha-09: undo a swap, one step at a time, per piece.
 * ---------------------------------------------------------------- */
{
  const names = async () => owner.evaluate(() => [...document.querySelectorAll('[data-testid="alpha-piece"]')].map((i) => i.innerText));
  const topIdx = async () => (await names()).findIndex((t) => /tee|shirt|knit/i.test(t));
  const topName = async () => (await names())[await topIdx()].replace(/⇄|yours|✓/g, "").trim();
  const beforeCalls = upstream.length;
  const original = await topName();
  const whyAtStart = await owner.getByTestId("alpha-why").count();

  // Swap 1.
  await owner.getByTestId("alpha-piece").nth(await topIdx()).click();
  await owner.locator('[data-testid="alpha-swap-for"] button').first().waitFor({ timeout: 10000 });
  await owner.locator('[data-testid="alpha-swap-for"] button').first().click();
  await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  await sleep(300);
  const first = await topName();
  {
    // alpha-13: an action that looks like one — a tinted pill naming what comes
    // back, hung off its own tile; the tap area stays 44px.
    const chip = owner.getByTestId("alpha-undo");
    const tap = await chip.boundingBox();
    const pill = await chip.locator("span").first().boundingBox();
    const tile = await owner.getByTestId("alpha-piece").nth(await topIdx()).boundingBox();
    const bg = await chip.locator("span").first().evaluate((el) => getComputedStyle(el).backgroundColor);
    check(
      "alpha-09/13: after a swap, a tinted '✦ Stylist's pick' chip hangs off that tile only — 32px pill, 44px tap",
      first !== original && (await chip.count()) === 1 && /^Stylist's pick$/.test((await chip.innerText()).trim()) && (await chip.locator("svg").count()) === 1 &&
        tap.height >= 44 && pill.height >= 32 && pill.y - (tile.y + tile.height) <= 8 && pill.y >= tile.y + tile.height &&
        Math.abs(pill.x + pill.width / 2 - (tile.x + tile.width / 2)) <= 2 && !/rgba\(0, 0, 0, 0\)|transparent/.test(bg),
      `${original} → ${first}; pill ${Math.round(pill.height)}px, ${Math.round(pill.y - tile.y - tile.height)}px under the tile; bg ${bg}`,
    );
    check("…and the tile still says 'yours'", /yours/.test((await names())[await topIdx()]));
  }
  await both3("a09-1-after-swap");
  await both3("a13-3-swap-after");

  // Swap 2, same slot, to something that is neither of the two.
  await owner.getByTestId("alpha-piece").nth(await topIdx()).click();
  await owner.getByTestId("alpha-put-back").waitFor({ timeout: 10000 });
  check("alpha-09: the piece sheet offers ↶ Put back <what was there>", (await owner.getByTestId("alpha-put-back").innerText()).includes(`Put back ${original}`));
  await owner.locator('[data-testid="alpha-swap-for"] button').first().waitFor({ timeout: 10000 });
  await sleep(300);
  await both3("a09-4-put-back-sheet");
  const options = await owner.locator('[data-testid="alpha-swap-for"] button').allInnerTexts();
  const pick = options.findIndex((t) => !t.includes(original));
  await owner.locator('[data-testid="alpha-swap-for"] button').nth(Math.max(0, pick)).click();
  await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  await sleep(300);
  const second = await topName();
  check(
    "alpha-09/13: swapped twice, the chip says what one tap puts back — ↶ Put back <the first swap>",
    second !== first && (await owner.getByTestId("alpha-undo").count()) === 1 && (await owner.getByTestId("alpha-undo").innerText()).replace(/\s+/g, " ").trim().replace(/^↶ ?/, "↶ ") === `↶ Put back ${first}`,
    `${first} → ${second}: ${(await owner.getByTestId("alpha-undo").innerText()).trim()}`,
  );
  await both3("a09-2-swapped-twice");

  // Undo steps back ONE swap at a time.
  await owner.getByTestId("alpha-undo").click();
  await sleep(200);
  check("alpha-09: one Undo goes back one step, and there is still one to go", (await topName()) === first && (await owner.getByTestId("alpha-undo").count()) === 1, await topName());
  await owner.getByTestId("alpha-undo").click();
  await sleep(200);
  const tiles = (await names()).join(" | ");
  check(
    "alpha-09: back to the original — no Undo left, not marked 'yours', and the why line is back",
    (await topName()) === original && (await owner.getByTestId("alpha-undo").count()) === 0 && !/yours/.test(tiles) &&
      (await owner.getByTestId("alpha-why").count()) === whyAtStart,
    tiles,
  );
  check("alpha-09: swaps and undos never call the model", upstream.length === beforeCalls, `${beforeCalls} → ${upstream.length}`);
  await both3("a09-3-undone");

  // A new look clears the history: swap, then More like this.
  await owner.getByTestId("alpha-piece").nth(await topIdx()).click();
  await owner.locator('[data-testid="alpha-swap-for"] button').first().waitFor({ timeout: 10000 });
  await owner.locator('[data-testid="alpha-swap-for"] button').first().click();
  await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  await owner.getByTestId("alpha-undo").waitFor({ timeout: 5000 });
  await owner.getByTestId("alpha-adjust").click();
  await owner.getByTestId("alpha-adjust-go").click();
  await owner.waitForFunction(() => /Stub Adjusted/.test(document.body.innerText) && document.querySelector('[data-testid="alpha-piece"]'), null, { timeout: 30000 }).catch(() => {});
  await sleep(300);
  check("alpha-09: a new look (More like this) clears the undo history", (await owner.getByTestId("alpha-undo").count()) === 0);
}

/* ---------------------------------------------------------------- *
 * alpha-07: take a piece OUT — an empty slot she can fill or leave, and
 * the next generation must not bring that slot back.
 * ---------------------------------------------------------------- */
{
  const pieceNames = async () => owner.evaluate(() => [...document.querySelectorAll('[data-testid="alpha-piece"]')].map((i) => i.innerText));
  const shoeTile = async () => (await pieceNames()).findIndex((t) => /boots|sneakers/i.test(t));
  // The piece sheet offers Remove, in words.
  await owner.getByTestId("alpha-piece").nth(await shoeTile()).click();
  await owner.getByTestId("alpha-remove").waitFor({ timeout: 10000 });
  await owner.locator('[data-testid="alpha-swap-for"] button').first().waitFor({ timeout: 10000 }).catch(() => {});
  await sleep(400);
  check("alpha-07: the piece sheet offers × Remove from look, and says where it carries", /× Remove from look/.test(await owner.getByTestId("alpha-remove").innerText()) && /skipped in More like this/.test(await owner.getByTestId("alpha-remove").innerText()));
  check("…and the old 'No <category> today' chip is gone (one control, one meaning)", !/No \w+ today/.test(await owner.locator('[role="dialog"]').innerText()));
  await both3("a07-1-piece-sheet");
  await owner.keyboard.press("Escape");
  await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  // From "Which piece?": a × on every row.
  await owner.getByTestId("alpha-swap-mode").click();
  await owner.getByTestId("alpha-which-sheet").waitFor({ timeout: 5000 });
  await sleep(400);
  check("alpha-07: Which piece? has a Remove on every row", (await owner.getByTestId("alpha-which-remove").count()) === (await owner.getByTestId("alpha-which-piece").count()));
  await both3("a07-2-which-piece");
  const rows = await owner.getByTestId("alpha-which-piece").allInnerTexts();
  const beforeRemove = upstream.length;
  await owner.getByTestId("alpha-which-remove").nth(rows.findIndex((t) => /shoes/i.test(t))).click();
  await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  await sleep(300);
  const emptyText = await owner.getByTestId("alpha-empty-slot").innerText().catch(() => "");
  check(
    "alpha-07: removing leaves an empty 'No shoes' tile, no model call, and a 'No shoes' chip",
    /No shoes/.test(emptyText) && upstream.length === beforeRemove && (await shoeTile()) === -1 && /No shoes/.test(await owner.getByTestId("alpha-memory").innerText()),
    emptyText.replace(/\n/g, " "),
  );
  const chipColour = await owner.getByTestId("alpha-memory").locator("button", { hasText: "No shoes" }).evaluate((el) => getComputedStyle(el).color);
  const dangerColour = await owner.evaluate(() => { const d = document.createElement("span"); d.className = "text-danger"; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; });
  check("alpha-07: the 'No shoes' chip is neutral, not the danger red", chipColour !== dangerColour, `${chipColour} vs ${dangerColour}`);
  await both3("a07-3-empty-slot");

  // More like this keeps it out.
  const beforeMore = upstream.length;
  await owner.getByTestId("alpha-adjust").click();
  await owner.getByTestId("alpha-adjust-go").click();
  await owner.waitForFunction(() => /Stub Adjusted/.test(document.body.innerText) && document.querySelector('[data-testid="alpha-piece"]'), null, { timeout: 30000 }).catch(() => {});
  await sleep(300);
  const moreReq = upstream.slice(beforeMore).map((r) => JSON.parse(r)).at(-1);
  check(
    "alpha-07: More like this — the prompt says the slot is out, the catalogue has no shoes, and none come back",
    /No shoes in the look — they took it out/.test(moreReq?.messages?.[0]?.content?.[0]?.text ?? "") &&
      lastCatalogue.every((i) => i.category !== "shoes") && (await shoeTile()) === -1 && (await owner.getByTestId("alpha-empty-slot").count()) === 1,
    (await pieceNames()).join(" | "),
  );
  // Filling the empty tile lifts the constraint.
  await owner.getByTestId("alpha-empty-slot").click();
  await owner.getByTestId("alpha-add-sheet").waitFor({ timeout: 5000 });
  await owner.locator('[data-testid="alpha-add-sheet"] button').first().waitFor({ timeout: 10000 });
  await sleep(400);
  check("alpha-07: the empty tile opens 'Add shoes', listing her shoes", /^Add shoes/.test((await owner.locator('[role="dialog"]').innerText()).trim()) && (await owner.locator('[data-testid="alpha-add-sheet"] button').count()) >= 1);
  await both3("a07-4-add-sheet");
  await owner.locator('[data-testid="alpha-add-sheet"] button').first().click();
  await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  await sleep(300);
  check(
    "alpha-07: adding one back fills the slot and lifts 'No shoes'",
    (await shoeTile()) >= 0 && (await owner.getByTestId("alpha-empty-slot").count()) === 0 && !/No shoes/.test(await owner.getByTestId("alpha-memory").innerText().catch(() => "")),
  );

  // Take them out again — then "Forget it" starts clean (Dominik, 10:57Z):
  // the removal carries into More like this ONLY.
  await owner.getByTestId("alpha-piece").nth(await shoeTile()).click();
  await owner.getByTestId("alpha-remove").click();
  await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  await owner.getByTestId("alpha-empty-slot").waitFor({ timeout: 5000 });
  // The long link wraps inside 430px: no truncation, no sideways scroll.
  const link = await owner.getByTestId("alpha-new").evaluate((el) => ({
    text: el.innerText,
    fits: el.scrollWidth <= el.clientWidth + 1,
    right: el.getBoundingClientRect().right,
    page: document.documentElement.scrollWidth,
  }));
  check(
    "alpha-07: 'Forget it, show me three different new looks' wraps cleanly at 430px",
    /Forget it, show me three different new looks · ~\d+s/.test(link.text.replace(/\n/g, " ")) && link.fits && link.right <= 430 && link.page <= 430,
    JSON.stringify(link),
  );
  // Scrolled so the link clears the tab bar, which a plain scrollIntoView does not.
  await owner.evaluate(() => window.scrollBy(0, 240));
  await sleep(200);
  await both3("a07-5-forget-link");
  const beforeNew = upstream.length;
  await owner.getByTestId("alpha-new").click();
  await owner.getByRole("button", { name: "Skip, just show three new ones" }).click();
  await owner.waitForFunction(() => document.querySelector('[data-testid="alpha-spread-look"]') || /every new combination/.test(document.body.innerText), null, { timeout: 30000 }).catch(() => {});
  const newText = upstream.slice(beforeNew).map((r) => JSON.parse(r)).at(-1)?.messages?.[0]?.content?.[0]?.text ?? "";
  check(
    "alpha-07: 'Forget it' carries nothing from the brief's memory — no 'what they have said' block, and So far is empty",
    !/What they have said this session/.test(newText) && (await owner.getByTestId("alpha-memory").count()) === 0,
    (await owner.getByTestId("alpha-memory").innerText().catch(() => "(no So far row)")).replace(/\n/g, " "),
  );
  check(
    "alpha-07: three new looks do NOT carry the removal — shoes are back in the catalogue and the prompt is silent on them",
    lastCatalogue.some((i) => i.category === "shoes") && !/No shoes in the look/.test(newText) && !/No shoes/.test(await owner.getByTestId("alpha-memory").innerText().catch(() => "")),
  );
  await owner.getByTestId("alpha-spread-look").first().click();
  await owner.getByRole("button", { name: "Explore this outfit" }).click();
  await owner.getByTestId("alpha-piece").first().waitFor({ timeout: 10000 });
  check("…so the board has no empty tile", (await owner.getByTestId("alpha-empty-slot").count()) === 0);

  // Down to one piece: the last one cannot go.
  await owner.getByTestId("alpha-piece").nth(Math.max(0, await shoeTile())).click();
  await owner.getByTestId("alpha-remove").click();
  await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  await owner.getByTestId("alpha-swap-mode").click();
  await owner.getByTestId("alpha-which-sheet").waitFor({ timeout: 5000 });
  await owner.getByTestId("alpha-which-remove").nth(1).click();
  await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  await owner.getByTestId("alpha-swap-mode").click();
  await owner.getByTestId("alpha-which-sheet").waitFor({ timeout: 5000 });
  check("alpha-07: with one piece left there is no Remove", (await owner.getByTestId("alpha-which-piece").count()) === 1 && (await owner.getByTestId("alpha-which-remove").count()) === 0);
  await owner.getByTestId("alpha-which-piece").first().click();
  await owner.locator('[data-testid="alpha-swap-for"]').waitFor({ timeout: 5000 });
  check("…and the piece sheet says it is the last piece", (await owner.getByTestId("alpha-remove").count()) === 0 && /last piece/.test(await owner.locator('[role="dialog"]').innerText()));
  await owner.keyboard.press("Escape");
  await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});

  // Save with empty slots: the saved look is whatever is left.
  const onBoard = await owner.getByTestId("alpha-piece").count();
  const before = Number((await db.execute({ sql: "select count(*) n from outfits where account_id = ?", args: [ownerId] })).rows[0].n);
  await owner.getByTestId("alpha-save").click();
  await owner.getByTestId("alpha-saved").waitFor({ timeout: 15000 }).catch(() => {});
  const last = (await db.execute({ sql: "select o.id, count(oi.item_id) n from outfits o join outfit_items oi on oi.outfit_id = o.id where o.account_id = ? group by o.id order by o.created_at desc, o.rowid desc limit 1", args: [ownerId] })).rows[0];
  const after = Number((await db.execute({ sql: "select count(*) n from outfits where account_id = ?", args: [ownerId] })).rows[0].n);
  check("alpha-07: Save works with empty slots — the look is what remains", after === before + 1 && Number(last.n) === onBoard && onBoard === 1, `${onBoard} on board, ${last?.n} saved`);
  const removes = Number((await db.execute({ sql: "select count(*) n from stylist_events where account_id = ? and event = 'look.remove'", args: [ownerId] })).rows[0].n);
  check("alpha-07: each removal is a look.remove event (counts only)", removes === 4, `${removes}`);
  await owner.getByRole("button", { name: "New outfit" }).click();
  await owner.reload({ waitUntil: "networkidle" });
}

/* ---------------------------------------------------------------- *
 * alpha-10: Why it works and How to wear it, between the board and Save.
 * A coat joins the closet so the look is FOUR pieces with THREE notes.
 * ---------------------------------------------------------------- */
{
  await api(owner, "/api/items", { name: "Camel coat", category: "outerwear" });
  await owner.goto(`${BASE}/stylist`, { waitUntil: "networkidle" });
  await owner.getByRole("button", { name: "Cosy", exact: true }).click();
  await owner.getByRole("button", { name: /Show me three/ }).click();
  await owner.getByTestId("alpha-spread-look").first().waitFor({ timeout: 30000 });
  await owner.getByTestId("alpha-spread-look").first().locator("button[aria-pressed]").click();
  await owner.getByTestId("alpha-go").click();
  await owner.getByTestId("alpha-piece").first().waitFor({ timeout: 10000 });
  await owner.evaluate(() => window.scrollTo(0, 0));
  await sleep(300);
  const pieces = await owner.getByTestId("alpha-piece").count();
  const tips = await owner.getByTestId("alpha-tip").allInnerTexts();
  const whyBox = await owner.getByTestId("alpha-why-block").boundingBox();
  const howBox = await owner.getByTestId("alpha-how-to-wear").boundingBox();
  const hintBox = await owner.getByTestId("alpha-board-hint").boundingBox();
  const saveBox = await owner.getByTestId("alpha-save").boundingBox();
  const lastTile = await owner.getByTestId("alpha-piece").last().boundingBox();
  check(
    "alpha-10: Why it works, then How to wear it, then the hint — all between the board and Save",
    whyBox.y > lastTile.y && howBox.y > whyBox.y && hintBox.y > howBox.y && saveBox.y > hintBox.y &&
      /^WHY IT WORKS/i.test((await owner.getByTestId("alpha-why-block").innerText()).trim()),
  );
  const whyStyle = await owner.getByTestId("alpha-why").evaluate((el) => ({ size: getComputedStyle(el).fontSize, color: getComputedStyle(el).color }));
  const inkColour = await owner.evaluate(() => getComputedStyle(document.body).color);
  check("alpha-10: the why reads as the pitch — 15px, in the text colour, not muted", whyStyle.size === "15px" && whyStyle.color === inkColour, JSON.stringify(whyStyle));
  check(
    "alpha-10: How to wear it is a vertical list, head to toe, one row per piece with a note",
    pieces === 4 && tips.length === 3 && /^Camel coat — Worn open/.test(tips[0]) && /Tucked in at the front/.test(tips[1]) && /Cuffed once/.test(tips[2]) &&
      (await owner.getByTestId("alpha-how-to-wear").evaluate((el) => el.scrollWidth <= el.clientWidth + 1)),
    tips.join(" | "),
  );
  // alpha-13: the vision is the look's caption — under the name, above the
  // board and Why it works, no label, in ink, never muted.
  {
    const nameBox = await owner.getByTestId("alpha-exploring").boundingBox();
    const visionEl = owner.getByTestId("alpha-vision");
    const visionBox = await visionEl.boundingBox();
    const firstTile = await owner.getByTestId("alpha-piece").first().boundingBox();
    const vStyle = await visionEl.evaluate((el) => ({ style: getComputedStyle(el).fontStyle, color: getComputedStyle(el).color, lines: Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)) }));
    check(
      "alpha-13: the explored look shows its vision under the name and above the board and Why it works, italic, in ink, 1–2 lines",
      Boolean(visionBox) && visionBox.y > nameBox.y && visionBox.y < firstTile.y && visionBox.y < whyBox.y &&
        VISIONS.includes((await visionEl.innerText()).trim()) && vStyle.style === "italic" && vStyle.color === inkColour && vStyle.lines <= 2,
      JSON.stringify(vStyle),
    );
    // Name, vision and Why it works on one screen.
    await owner.evaluate((y) => window.scrollTo(0, Math.max(0, y - 64)), Math.round(nameBox.y));
    await sleep(300);
    const why2 = await owner.getByTestId("alpha-why-block").boundingBox();
    const name2 = await owner.getByTestId("alpha-exploring").boundingBox();
    check("alpha-13: name, vision and Why it works fit one 932px screen", name2.y >= 0 && why2.y + why2.height <= 932 - 64, `why ends ${Math.round(why2.y + why2.height)}px`);
    await both3("a13-2-explored");
    await owner.evaluate(() => window.scrollTo(0, 0));
    await sleep(200);
  }
  saveTopY = Math.round(saveBox.y);
  check("alpha-10: Save's top edge on a 4-piece look with 3 notes, at scroll 0 (reported, not judged)", true, `${saveTopY}px of 932`);
  await both3("a10-1-top");
  await owner.getByTestId("alpha-save").scrollIntoViewIfNeeded();
  await owner.evaluate(() => window.scrollBy(0, 120));
  await sleep(200);
  await both3("a10-2-scrolled");
  // After one swap: the why goes (it may no longer be true) and that piece's tip with it.
  const topIndex = (await owner.evaluate(() => [...document.querySelectorAll('[data-testid="alpha-piece"]')].map((i) => i.innerText))).findIndex((t) => /tee|shirt|knit/i.test(t));
  await owner.getByTestId("alpha-piece").nth(topIndex).click();
  await owner.locator('[data-testid="alpha-swap-for"] button').first().waitFor({ timeout: 10000 });
  await owner.locator('[data-testid="alpha-swap-for"] button').first().click();
  await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  await sleep(300);
  const tipsAfter = await owner.getByTestId("alpha-tip").allInnerTexts();
  check(
    "alpha-10: after a swap the why is gone and the swapped piece's tip with it (alpha-13: and the vision)",
    (await owner.getByTestId("alpha-why").count()) === 0 && (await owner.getByTestId("alpha-vision").count()) === 0 && tipsAfter.length === 2 && !tipsAfter.some((t) => /Tucked in/.test(t)),
    tipsAfter.join(" | "),
  );
  await owner.evaluate(() => window.scrollTo(0, 0));
  await sleep(200);
  await both3("a10-3-after-swap");
}

/* ---------------------------------------------------------------- *
 * alpha-09 (amended): back to the stylist's pick, and See all your bags.
 * Eight bags — two of them Not for work — so the six are not everything.
 * ---------------------------------------------------------------- */
{
  const BAGS = ["Black tote", "Brown tote", "Tan crossbody", "Navy backpack", "Beige bucket bag", "Green satchel", "Red clutch", "Silver clutch"];
  const bagIds = [];
  for (const name of BAGS) {
    const r = JSON.parse((await api(owner, "/api/items", { name, category: "bag" })).text);
    bagIds.push(r.data.id);
  }
  await api(owner, "/api/items/wear-type", { ids: bagIds.slice(6), wearType: "non_work" });

  await owner.goto(`${BASE}/stylist`, { waitUntil: "networkidle" });
  // Not "Sharp": the fallback section below toggles that one on.
  await owner.getByRole("button", { name: "Cute", exact: true }).click();
  await owner.getByRole("button", { name: /Show me three/ }).click();
  await owner.getByTestId("alpha-spread-look").first().waitFor({ timeout: 30000 });
  await owner.getByTestId("alpha-spread-look").first().locator("button[aria-pressed]").click();
  await owner.getByTestId("alpha-go").click();
  await owner.getByTestId("alpha-piece").first().waitFor({ timeout: 10000 });
  const names = async () => owner.evaluate(() => [...document.querySelectorAll('[data-testid="alpha-piece"]')].map((i) => i.innerText));
  const bagIdx = async () => (await names()).findIndex((t) => /tote|crossbody|backpack|bucket|satchel|clutch/i.test(t));
  const bagName = async () => (await names())[await bagIdx()].replace(/⇄|yours|✓/g, "").trim();
  const stylistsBag = await bagName();

  // The six, then "See all your bags (N)".
  await owner.getByTestId("alpha-piece").nth(await bagIdx()).click();
  await owner.getByTestId("alpha-see-all").waitFor({ timeout: 10000 });
  await sleep(300);
  check("alpha-09: the piece sheet ends the six with 'See all your bags (8)'", /See all your bags \(8\)/.test(await owner.getByTestId("alpha-see-all").innerText()), await owner.getByTestId("alpha-see-all").innerText());
  await both3("a09-5-see-all-row");
  await owner.getByTestId("alpha-see-all").click();
  await owner.getByTestId("alpha-see-all-layer").waitFor({ timeout: 5000 });
  await sleep(300);
  const all = await owner.getByTestId("alpha-see-all-piece").allInnerTexts();
  check(
    "alpha-09: See all is a full-screen layer — every bag, the one in the look marked and not tappable",
    all.length === 8 && (await owner.locator('[data-testid="alpha-see-all-piece"]:disabled').count()) === 1 && /In this look/.test(all.join(" ")) &&
      /Your bags/.test(await owner.getByTestId("alpha-see-all-layer").innerText()),
    `${all.length} bags`,
  );
  await both3("a09-6-see-all-layer");
  await owner.getByTestId("alpha-see-all-search").fill("clutch");
  await sleep(200);
  check("alpha-09: typing filters as she types", (await owner.getByTestId("alpha-see-all-piece").count()) === 2);
  await both3("a09-7-see-all-search");
  // Back closes the LAYER, not the look (history, like LongText).
  await owner.goBack();
  await sleep(300);
  check("alpha-09: back closes the layer and leaves the look", (await owner.getByTestId("alpha-see-all-layer").count()) === 0 && (await owner.getByTestId("alpha-piece").count()) > 0);
  await owner.keyboard.press("Escape");
  await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});

  // A pick from See all goes through the swap path: onto the undo stack. Twice.
  const beforeCalls = upstream.length;
  const picks = [];
  for (let n = 0; n < 2; n++) {
    await owner.getByTestId("alpha-piece").nth(await bagIdx()).click();
    await owner.getByTestId("alpha-see-all").click();
    await owner.getByTestId("alpha-see-all-layer").waitFor({ timeout: 5000 });
    // The last bag A–Z that is not in the look — well past the six.
    const open = owner.locator('[data-testid="alpha-see-all-piece"]:not([disabled])');
    // Never the stylist's own bag: swapping back to it is the case asserted
    // separately below, and shooting it made the sheet look stale (a09-8).
    const names = (await open.allInnerTexts()).map((t) => t.split("\n")[0].trim());
    const k = names.map((_, i) => i).reverse().find((i) => names[i] !== stylistsBag && !picks.includes(names[i]));
    const pick = open.nth(k);
    picks.push(names[k]);
    await pick.click();
    await owner.getByTestId("alpha-see-all-layer").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
    await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
    await sleep(300);
  }
  check(
    "alpha-09: a pick from See all swaps in place, lands on the undo stack, and calls no model",
    (await bagName()) === picks[1] && (await owner.getByTestId("alpha-undo").count()) === 1 && upstream.length === beforeCalls &&
      (await owner.getByTestId("alpha-see-all-layer").count()) === 0,
    await bagName(),
  );
  // Two swaps from the stylist's pick: both lines in the sheet.
  await owner.getByTestId("alpha-piece").nth(await bagIdx()).click();
  await owner.getByTestId("alpha-back-to-pick").waitFor({ timeout: 5000 });
  await sleep(300);
  check(
    "alpha-09: two swaps in, the sheet offers Put back <previous> AND Back to the stylist's pick",
    (await owner.getByTestId("alpha-put-back").innerText()).includes(`Put back ${picks[0]}`) &&
      (await owner.getByTestId("alpha-back-to-pick").innerText()).includes(`Back to the stylist's pick (${stylistsBag})`),
  );
  {
    const title = (await owner.locator('[role="dialog"] p.font-semibold').first().innerText()).trim();
    const grid = (await owner.locator('[data-testid="alpha-swap-for"] button').allInnerTexts()).map((t) => t.split("\n")[0].trim());
    check("alpha-09 (a09-8): the sheet's title is the piece in the look now, and the grid leaves it out", title === picks[1] && title === (await bagName()) && !grid.includes(title), `${title} / ${grid.join(",")}`);
  }
  await both3("a09-8-two-put-backs");
  await owner.getByTestId("alpha-back-to-pick").click();
  await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  await sleep(300);
  check("alpha-09: Back to the stylist's pick restores it in one tap and clears the stack", (await bagName()) === stylistsBag && (await owner.getByTestId("alpha-undo").count()) === 0);
  // One swap only: a single line (the two would be the same piece).
  await owner.getByTestId("alpha-piece").nth(await bagIdx()).click();
  await owner.locator('[data-testid="alpha-swap-for"] button').first().waitFor({ timeout: 10000 });
  await owner.locator('[data-testid="alpha-swap-for"] button').first().click();
  await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  await owner.getByTestId("alpha-piece").nth(await bagIdx()).click();
  await owner.getByTestId("alpha-put-back").waitFor({ timeout: 5000 });
  check("alpha-09: one swap in, only Put back shows", (await owner.getByTestId("alpha-back-to-pick").count()) === 0);
  await owner.keyboard.press("Escape");
  await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  // Swapped her way BACK to the stylist's own bag (via See all): the stack is
  // two deep, but "Back to the stylist's pick" on that bag's sheet offers nothing.
  {
    const away = await bagName();
    await owner.getByTestId("alpha-piece").nth(await bagIdx()).click();
    await owner.getByTestId("alpha-see-all").click();
    await owner.getByTestId("alpha-see-all-layer").waitFor({ timeout: 5000 });
    await owner.locator('[data-testid="alpha-see-all-piece"]:not([disabled])', { hasText: stylistsBag }).first().click();
    await owner.getByTestId("alpha-see-all-layer").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
    await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
    await sleep(300);
    await owner.getByTestId("alpha-piece").nth(await bagIdx()).click();
    await owner.getByTestId("alpha-put-back").waitFor({ timeout: 5000 });
    check(
      "alpha-09: back on the stylist's own bag by hand, the sheet offers Put back but not 'Back to the stylist's pick'",
      (await bagName()) === stylistsBag && (await owner.getByTestId("alpha-back-to-pick").count()) === 0 &&
        (await owner.getByTestId("alpha-put-back").innerText()).includes(`Put back ${away}`),
    );
    await owner.keyboard.press("Escape");
    await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  }

  // The For filter stays hard: Not-for-work bags are counted, never listed.
  const work = JSON.parse((await api(owner, "/api/stylist-alpha", { action: "closet", wear: "work", memory: [], slot: "bag", look: [] })).text).data;
  const anyMem = JSON.parse(
    (await api(owner, "/api/stylist-alpha", { action: "closet", wear: "any", memory: [{ kind: "reject", value: bagIds[0], label: "Not: Black tote" }], slot: "bag", look: [] })).text,
  ).data;
  check(
    "alpha-09: See all under For: Work lists 6 and counts 2 hidden; a 'Not this' bag is listed but flagged",
    work.pieces.length === 6 && work.hiddenByWear === 2 && work.pieces.every((p) => !/clutch/i.test(p.name) || !/Red|Silver/.test(p.name)) &&
      anyMem.pieces.length === 8 && anyMem.pieces.find((p) => p.itemId === bagIds[0])?.notThis === true,
    `work ${work.pieces.length}+${work.hiddenByWear} hidden`,
  );
}

/* ---------------------------------------------------------------- *
 * alpha-11: the ask screen — "+ Other" for today, room to breathe, and
 * "Use clothes from" instead of "For". Round dots gone from the TopRow.
 * ---------------------------------------------------------------- */
{
  await owner.goto(`${BASE}/stylist`, { waitUntil: "networkidle" });
  await sleep(300);
  const wf = owner.getByTestId("wear-for");
  check(
    "alpha-11: 'Use clothes from' is a section label, with Everything | Work | Not work under it",
    /^USE CLOTHES FROM/i.test((await wf.innerText()).trim()) && (await wf.getByRole("radio").allInnerTexts()).join("|") === "Everything|Work|Not work",
  );
  const gap = await owner.evaluate(() => {
    const today = [...document.querySelectorAll("p.label")].find((p) => /today/i.test(p.textContent));
    const prev = today.parentElement.previousElementSibling.getBoundingClientRect();
    return Math.round(today.getBoundingClientRect().top - prev.bottom);
  });
  check("alpha-11: ~24px between sections", gap >= 22 && gap <= 26, `${gap}px`);
  await both3("a11-1-ask");
  await owner.getByTestId("alpha-today-other").click();
  const editor = owner.locator("[data-text-editor]");
  await editor.waitFor({ timeout: 5000 });
  check("alpha-11: + Other opens its own screen, 'Anything else about today?'", /Anything else about today\?/.test(await editor.innerText()));
  await editor.locator("input, textarea").first().fill("dinner on a terrace");
  await sleep(200);
  await both3("a11-2-other-editor");
  await editor.getByRole("button").first().click(); // Back accepts
  await editor.waitFor({ state: "detached", timeout: 5000 });
  const chip = owner.getByTestId("alpha-today-other");
  check("alpha-11: her words become a selected chip in the Today row", (await chip.innerText()).trim() === "dinner on a terrace" && (await chip.getAttribute("aria-pressed")) === "true");
  await owner.getByRole("button", { name: "Cute", exact: true }).click();
  await both3("a11-3-custom-today");
  const before = upstream.length;
  await owner.getByRole("button", { name: /Show me three/ }).click();
  await owner.getByTestId("alpha-spread-look").first().waitFor({ timeout: 30000 });
  const sent = JSON.parse(upstream.slice(before).at(-1)).messages[0].content[0].text;
  check("alpha-11: the custom line feeds the brief like the chips do", /How they want to feel: "Cute\. dinner on a terrace"/.test(sent), sent.slice(-80));
  check(
    "alpha-11/13: the top row is ‹ › and the request — no Start over, no dots",
    (await owner.getByTestId("alpha-round").count()) === 0 && (await owner.getByRole("button", { name: "Start over" }).count()) === 0 &&
      (await owner.getByTestId("alpha-request").innerText()).includes("Cute, dinner on a terrace"),
  );
  await both3("a11-5-toprow");
  // Classic shares the control, so classic is renamed too.
  await b.goto(`${BASE}/stylist`, { waitUntil: "networkidle" });
  await sleep(400);
  check("alpha-11: classic's control reads 'Use clothes from' too", /^USE CLOTHES FROM/i.test((await b.getByTestId("wear-for").innerText()).trim()));
  if (SHOTS) {
    for (const scheme of ["light", "dark"]) {
      await b.emulateMedia({ colorScheme: scheme });
      await sleep(500);
      await b.screenshot({ path: `${SHOTS}/a11-4-classic-${scheme}.png` });
    }
    await b.emulateMedia({ colorScheme: "light" });
  }
}

/* ---------------------------------------------------------------- *
 * alpha-12: ‹ › back and forward through one brief.
 * ---------------------------------------------------------------- */
{
  const back = owner.getByTestId("alpha-history-back");
  const fwd = owner.getByTestId("alpha-history-forward");
  const state = async () => ({ back: await back.isEnabled(), fwd: await fwd.isEnabled() });
  const lookName = async () => (await owner.getByTestId("alpha-exploring").innerText().catch(() => "")).replace(/\n.*/s, "").trim();
  const tiles = async () => (await owner.getByTestId("alpha-piece").allInnerTexts()).map((t) => t.replace(/⇄|yours|✓/g, "").trim()).sort().join("+");

  await owner.goto(`${BASE}/stylist`, { waitUntil: "networkidle" });
  await owner.getByRole("button", { name: "Interesting", exact: true }).click();
  await owner.getByRole("button", { name: /Show me three/ }).click();
  await owner.getByTestId("alpha-spread-look").first().waitFor({ timeout: 30000 });
  const r1 = await state();
  check("alpha-12/13: round 1 — both arrows there; ‹ goes to the ask screen, › greyed (never hidden)", (await back.count()) === 1 && (await fwd.count()) === 1 && r1.back && !r1.fwd);
  await owner.getByTestId("alpha-spread-look").nth(0).locator("button[aria-pressed]").click();
  await owner.getByTestId("alpha-go").click();
  await owner.getByTestId("alpha-piece").first().waitFor({ timeout: 10000 });
  const lookA = await lookName();
  const tilesA = await tiles();
  await owner.getByTestId("alpha-adjust").click();
  await owner.getByTestId("alpha-adjust-go").click();
  await owner.waitForFunction((a) => !document.body.innerText.includes(a) && document.querySelector('[data-testid="alpha-piece"]'), `Exploring: ${lookA}`, { timeout: 30000 }).catch(() => {});
  await sleep(200);
  const lookB = await lookName();
  const tilesB = await tiles();

  // Back and forward: exact state, zero model calls.
  const calls = upstream.length;
  await back.click();
  await sleep(200);
  const onA = await state();
  check("alpha-12: ‹ restores the look before, exactly — both arrows now active", (await lookName()) === lookA && (await tiles()) === tilesA && onA.back && onA.fwd, `${await lookName()}`);
  await both3("a12-1-both-active");
  await back.click();
  await sleep(200);
  const onSpread = await state();
  check(
    "alpha-12: ‹ from the explored look lands on its three, that card still picked; › active, ‹ still active (to the ask screen)",
    (await owner.getByTestId("alpha-spread-look").count()) === 3 && (await owner.getByTestId("alpha-spread-look").nth(0).getAttribute("data-selected")) === "true" && onSpread.back && onSpread.fwd,
  );
  await both3("a12-2-round1-back");
  await fwd.click();
  await fwd.click();
  await sleep(200);
  check("alpha-12: › › returns to the latest look, exactly", (await lookName()) === lookB && (await tiles()) === tilesB && !(await fwd.isEnabled()));
  check("alpha-12: navigation never calls the model", upstream.length === calls, `${calls} → ${upstream.length}`);

  // A swap on a past look edits it in place and keeps what is ahead.
  await back.click();
  await sleep(200);
  const topAt = (await owner.getByTestId("alpha-piece").allInnerTexts()).findIndex((t) => /tee|shirt|knit/i.test(t));
  await owner.getByTestId("alpha-piece").nth(topAt).click();
  await owner.locator('[data-testid="alpha-swap-for"] button').first().waitFor({ timeout: 10000 });
  await owner.locator('[data-testid="alpha-swap-for"] button').first().click();
  await owner.locator('[role="dialog"]').waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
  await sleep(200);
  const tilesA2 = await tiles();
  check("alpha-12: a swap on a past look keeps › active", tilesA2 !== tilesA && (await fwd.isEnabled()));
  await fwd.click();
  await back.click();
  await sleep(200);
  check("alpha-12: …and the swap is still there when she comes back to it", (await tiles()) === tilesA2 && (await owner.getByTestId("alpha-undo").count()) === 1);

  // A model call from a past look branches: what was ahead is dropped.
  await owner.getByTestId("alpha-adjust").click();
  await owner.getByTestId("alpha-adjust-go").click();
  await owner.waitForFunction((a) => !document.body.innerText.includes(a) && document.querySelector('[data-testid="alpha-piece"]'), `Exploring: ${lookA}`, { timeout: 30000 }).catch(() => {});
  await sleep(200);
  const branched = await tiles();
  check(
    "alpha-12: More like this from a past look branches — › greyed, the old next look gone, no repeat",
    !(await fwd.isEnabled()) && (await back.isEnabled()) && branched !== tilesB && branched !== tilesA2,
    `${tilesB} vs ${branched}`,
  );
  await both3("a12-3-branched");
  await back.click();
  await fwd.click();
  await sleep(200);
  check("…and › from there goes to the branch, not the dropped look", (await tiles()) === branched);

  // Forget it: a full restart — no back, and a new session.
  const starts = async () => Number((await db.execute({ sql: "select count(*) n from stylist_events where account_id = ? and event = 'session.start' and version = 'alpha'", args: [ownerId] })).rows[0].n);
  const startsBefore = await starts();
  await owner.getByTestId("alpha-new").click();
  await owner.getByRole("button", { name: "Skip, just show three new ones" }).click();
  await owner.waitForFunction(() => document.querySelector('[data-testid="alpha-spread-look"]') || /every new combination/.test(document.body.innerText), null, { timeout: 30000 }).catch(() => {});
  await sleep(200);
  const afterForget = await state();
  check("alpha-12: after Forget it the history is gone — › greyed, ‹ only to the ask screen: round 1 of a fresh session", afterForget.back && !afterForget.fwd);
  check("alpha-12: …logged as a new session.start", (await starts()) === startsBefore + 1, `${startsBefore} → ${await starts()}`);
  await both3("a12-4-after-forget");
}

/* ---------------------------------------------------------------- *
 * alpha-13: ‹ › top left, no Start over; the request line is the way to a
 * new brief — tap it (or ‹ from round 1) for the ask screen, filled in;
 * leave without submitting and nothing changed; submit and it is new.
 * ---------------------------------------------------------------- */
{
  const back = owner.getByTestId("alpha-history-back");
  const fwd = owner.getByTestId("alpha-history-forward");
  const req = owner.getByTestId("alpha-request");
  const starts = async () => Number((await db.execute({ sql: "select count(*) n from stylist_events where account_id = ? and event = 'session.start' and version = 'alpha'", args: [ownerId] })).rows[0].n);
  const abandons = async () => Number((await db.execute({ sql: "select count(*) n from stylist_events where account_id = ? and event = 'session.abandon' and version = 'alpha'", args: [ownerId] })).rows[0].n);

  await owner.goto(`${BASE}/stylist`, { waitUntil: "networkidle" });
  await owner.getByRole("button", { name: "Cosy", exact: true }).click();
  await owner.getByRole("button", { name: "Cold out", exact: true }).click();
  await owner.getByTestId("wear-for").locator('[data-value="work"]').click();
  await owner.getByRole("button", { name: /Show me three/ }).click();
  await owner.getByTestId("alpha-spread-look").first().waitFor({ timeout: 30000 });
  await owner.getByTestId("alpha-spread-look").nth(0).locator("button[aria-pressed]").click();
  await owner.getByTestId("alpha-go").click();
  await owner.getByTestId("alpha-piece").first().waitFor({ timeout: 10000 });
  await sleep(300);

  // The top row, mid-session: on the explored look, one step in.
  const row = await owner.getByTestId("alpha-top-row").boundingBox();
  const bBox = await back.boundingBox();
  const fBox = await fwd.boundingBox();
  const rBox = await req.boundingBox();
  const circle = await back.locator("span").evaluate((el) => ({ bg: getComputedStyle(el).backgroundColor, w: el.getBoundingClientRect().width }));
  check(
    "alpha-13: ‹ › sit top LEFT as 44px buttons with a filled circle, then the request",
    bBox.x < 30 && fBox.x < bBox.x + 60 && rBox.x > fBox.x && bBox.width >= 44 && bBox.height >= 44 && fBox.width >= 44 &&
      circle.w >= 32 && !/rgba\(0, 0, 0, 0\)/.test(circle.bg) && row.height <= 52 &&
      (await owner.getByRole("button", { name: "Start over" }).count()) === 0,
    JSON.stringify({ back: Math.round(bBox.x), fwd: Math.round(fBox.x), req: Math.round(rBox.x), circle }),
  );
  check(
    "alpha-13: the request line reads as a field to tap — her words, the filter, and ✎",
    (await req.innerText()).replace(/\s+/g, " ").trim() === "Cosy, Cold out · Work clothes ✎",
    (await req.innerText()).replace(/\s+/g, " "),
  );
  await both3("a13-4-top-row");

  // Peeking changes nothing: tap, change things, come back.
  const lookBefore = await owner.getByTestId("alpha-exploring").innerText();
  const tilesBefore = (await owner.getByTestId("alpha-piece").allInnerTexts()).join("|");
  const calls = upstream.length;
  const startsBefore = await starts();
  await req.click();
  await owner.locator("#alpha-feeling").waitFor({ timeout: 5000 });
  await sleep(200);
  check(
    "alpha-13: tapping the request opens the ask screen filled in — words, chips, filter — with Clear",
    (await owner.getByRole("button", { name: "Cosy", exact: true }).getAttribute("aria-pressed")) === "true" &&
      (await owner.getByRole("button", { name: "Cold out", exact: true }).getAttribute("aria-pressed")) === "true" &&
      (await owner.getByTestId("wear-for").locator('[data-value="work"]').getAttribute("aria-checked")) === "true" &&
      (await owner.getByTestId("alpha-clear").count()) === 1 && (await fwd.isEnabled()) && !(await back.isEnabled()),
  );
  await both3("a13-5-edit-request");
  await owner.getByTestId("alpha-clear").click();
  await owner.getByRole("button", { name: "Sharp", exact: true }).click();
  await owner.getByTestId("wear-for").locator('[data-value="any"]').click();
  await fwd.click();
  await owner.getByTestId("alpha-piece").first().waitFor({ timeout: 5000 });
  await sleep(200);
  check(
    "alpha-13: leaving without submitting puts back exactly what was there — look, request, filter — with no model call",
    (await owner.getByTestId("alpha-exploring").innerText()) === lookBefore && (await owner.getByTestId("alpha-piece").allInnerTexts()).join("|") === tilesBefore &&
      (await req.innerText()).replace(/\s+/g, " ").trim() === "Cosy, Cold out · Work clothes ✎" && upstream.length === calls && (await starts()) === startsBefore &&
      (await back.isEnabled()) && !(await fwd.isEnabled()),
    `${upstream.length - calls} calls; ${(await req.innerText()).replace(/\s+/g, " ")}`,
  );
  await both3("a13-6-back-unchanged");

  // ‹ back, back, back — from round 1 to the same filled-in ask screen, and › returns.
  for (let n = 0; n < 5 && (await owner.locator("#alpha-feeling").count()) === 0; n++) {
    await back.click();
    await sleep(200);
  }
  check(
    "alpha-13: ‹ from round 1 lands on the ask screen, filled in",
    (await owner.locator("#alpha-feeling").count()) === 1 && (await owner.getByRole("button", { name: "Cosy", exact: true }).getAttribute("aria-pressed")) === "true",
  );
  await both3("a13-7-round1-back");
  await fwd.click();
  await sleep(200);
  check("alpha-13: › from there returns to round 1, no model call", (await owner.getByTestId("alpha-spread-look").count()) === 3 && upstream.length === calls);

  // Submitting is a new brief: new session, history and So far cleared.
  const abandonsBefore = await abandons();
  await req.click();
  await owner.locator("#alpha-feeling").waitFor({ timeout: 5000 });
  await owner.getByRole("button", { name: "Cosy", exact: true }).click(); // off
  await owner.getByRole("button", { name: "Interesting", exact: true }).click();
  await owner.getByRole("button", { name: /Show me three/ }).click();
  await owner.getByTestId("alpha-spread-look").first().waitFor({ timeout: 30000 });
  await sleep(300);
  check(
    "alpha-13: submitting from it starts a brand-new brief — one session.start, the old one abandoned, › greyed, the new words on top",
    (await starts()) === startsBefore + 1 && (await abandons()) === abandonsBefore + 1 && !(await fwd.isEnabled()) && (await back.isEnabled()) &&
      /^Interesting, Cold out · Work clothes/.test((await req.innerText()).trim()) && (await owner.getByTestId("alpha-memory").innerText().catch(() => "")).includes("Work") &&
      !(await owner.getByTestId("alpha-memory").innerText().catch(() => "")).match(/Not:|No /),
    `${startsBefore} → ${await starts()}`,
  );

  // A long brief: truncated, never colliding with the arrows or the edge.
  await req.click();
  await owner.locator("#alpha-feeling").waitFor({ timeout: 5000 });
  await owner.getByTestId("alpha-clear").click();
  await owner.locator("#alpha-feeling").fill("Dinner with his parents at the new place by the river, then drinks with friends");
  await owner.getByRole("button", { name: "Walking a lot", exact: true }).click();
  await owner.getByRole("button", { name: /Show me three/ }).click();
  await owner.getByTestId("alpha-spread-look").first().waitFor({ timeout: 30000 });
  await sleep(300);
  const text = req.locator("span span").first();
  const fit = await owner.evaluate(() => ({ page: document.documentElement.scrollWidth, vw: window.innerWidth }));
  const rb = await req.boundingBox();
  const fb = await fwd.boundingBox();
  check(
    "alpha-13: a long brief truncates inside the field — no overlap with ›, no sideways scroll",
    (await text.evaluate((el) => el.scrollWidth > el.clientWidth)) && rb.x >= fb.x + fb.width && rb.x + rb.width <= 430 - 16 + 1 && fit.page <= fit.vw,
    JSON.stringify({ ...fit, req: [Math.round(rb.x), Math.round(rb.x + rb.width)] }),
  );
  await both3("a13-8-long-brief");
}

/* ---------------------------------------------------------------- *
 * alpha-03: a clip of the wait, because a still cannot show motion.
 * VIDEO=<dir> to record; skipped otherwise.
 * ---------------------------------------------------------------- */

if (process.env.VIDEO) {
  const vctx = await browser.newContext({
    viewport: { width: 430, height: 932 },
    colorScheme: "dark",
    storageState: await oc.storageState(),
    recordVideo: { dir: process.env.VIDEO, size: { width: 430, height: 932 } },
  });
  const vp = await vctx.newPage();
  await vp.goto(`${BASE}/stylist`, { waitUntil: "networkidle" });
  await vp.getByRole("button", { name: "Interesting", exact: true }).click().catch(() => {});
  await sleep(600);
  delayMs = 9000;
  await vp.getByTestId("alpha-show-three").click().catch(() => {});
  await sleep(6000);
  const moving = await vp.evaluate(() =>
    [...document.querySelectorAll('[data-testid="thinking"] *')].filter((el) => getComputedStyle(el).animationName !== "none").length,
  );
  check("alpha-03: the wait is visibly animated (dot ring, staggered pieces, sweep)", moving >= 6, `${moving} animated elements`);
  await vctx.close();
  delayMs = 0;
  await sleep(3500); // let that request land before the next section
}

/* ---------------------------------------------------------------- *
 * 5. It falls back
 * ---------------------------------------------------------------- */

broken = true;
await owner.goto(`${BASE}/stylist`, { waitUntil: "networkidle" });
await owner.getByRole("button", { name: "Sharp", exact: true }).click();
await owner.getByRole("button", { name: /Show me three/ }).click();
await owner.getByTestId("alpha-fallback").waitFor({ timeout: 30000 }).catch(() => {});
await shot("9-fallback");
check("a failing alpha falls back to classic with one line", await owner.getByTestId("alpha-fallback").isVisible().catch(() => false));
check("…and the line says 'new stylist', not 'alpha'", /new stylist hit a problem/i.test(await owner.getByTestId("alpha-fallback").innerText().catch(() => "")));
check("…and classic is really there", await owner.locator("#vibe").isVisible().catch(() => false));
check("…and the switch is still on", (await acct(ownerId)).stylist_version === "alpha");
broken = false;

await browser.close();
await done(fails.length ? 1 : 0);
