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
import { rmSync, openSync } from "node:fs";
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
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------------------------------------------------------- *
 * 2. Source — no server needed
 * ---------------------------------------------------------------- */

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const untouched = git("diff", "--name-only", BASE_REF, "--", "src/components/StylistWorkbench.tsx", "src/app/api/style/route.ts").trim();
check("StylistWorkbench and /api/style have no diff against the base", untouched === "", untouched);
const stylistDiff = git("diff", "-U0", BASE_REF, "--", "src/lib/ai/stylist.ts")
  .split("\n")
  .filter((l) => /^[+-][^+-]/.test(l));
const minus = stylistDiff.filter((l) => l.startsWith("-")).map((l) => l.slice(1));
const plus = stylistDiff.filter((l) => l.startsWith("+")).map((l) => l.slice(1).replace(/^export /, ""));
check(
  "stylist.ts differs from the base only by `export` keywords",
  JSON.stringify(minus) === JSON.stringify(plus),
  `${stylistDiff.length} changed lines`,
);

/* ---------------------------------------------------------------- *
 * The stub model: records every request, answers from the catalogue it was sent
 * ---------------------------------------------------------------- */

let broken = false;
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
  if (!/DELIGHTFUL/.test(system)) {
    return { shortfall: null, outfits: [{ name: "Stub Navy Denim", rationale: "Stub.", pieces: [pc(tops[0]), pc(bottoms[0])] }] };
  }
  alphaCall++;
  const keep = [...user.matchAll(/KEEP .*? \((\S+)\) —/g)].map((m) => m[1]);
  const keptTop = tops.find((t) => keep.includes(t.id));
  const look = (n, level) => ({
    ...(level ? { level } : {}),
    name: `Stub Look ${alphaCall}-${n}`,
    why: "Stub why.",
    gaveWay: null,
    pieces: [
      pc(keptTop ?? tops[(alphaCall + n) % tops.length]),
      pc(bottoms[(alphaCall * 3 + n) % bottoms.length]),
      pc(shoes[(n + alphaCall) % shoes.length]),
    ],
  });
  if (!tops.length || !bottoms.length || !shoes.length) return { shortfall: null, looks: [] };
  if (/Give a spread of three/.test(user)) {
    return { shortfall: null, looks: [look(0, "wild"), look(1, "familiar"), look(2, "stretch")] };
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
  });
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
  const stamp = `alpha-${Date.now()}`;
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
const ownerCreds = await signIn(owner, BASE, "alpha-owner");
const bc = await ctx();
const b = await bc.newPage();
const bCreds = await signIn(b, BASE, "alpha-b");

const db = createClient({ url: `file:${DIR}/clother.db` });
const idOf = async (email) => (await db.execute({ sql: "select id from accounts where email = ?", args: [email] })).rows[0].id;
const ownerId = await idOf(ownerCreds.email);
const bId = await idOf(bCreds.email);
const acct = async (id) => (await db.execute({ sql: "select alpha_access, stylist_version from accounts where id = ?", args: [id] })).rows[0];

check("migration 016: a new account has no access and is on classic", JSON.stringify(await acct(bId)) === JSON.stringify({ alpha_access: 0, stylist_version: "classic" }), JSON.stringify(await acct(bId)));

await start({ CLOTHER_OWNER_ACCOUNT: ownerId });

// Through the context's own request client: it carries the session cookie and
// cannot be torn down by a page navigating under it (the restart reloads them).
const api = async (page, path, body) => {
  const r = await page.request.post(`${BASE}${path}`, { data: body });
  return { status: r.status(), text: await r.text() };
};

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
 * 3. Nobody else sees it
 * ---------------------------------------------------------------- */

const html = async (page) => {
  const r = await page.request.get(`${BASE}/stylist`);
  return (await r.text())
    // Per-render noise that is not the page: build/chunk ids and flight data.
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/\s(nonce|data-precedence|href|src)="[^"]*"/g, "");
};
const bBefore = await html(b);
check("no access: no switch on /stylist", !/alpha-switch|New stylist \(alpha\)/.test(bBefore));
check("no access: the classic field is there", /id="vibe"/.test(bBefore));
check("no access: /api/stylist-version is 404", (await api(b, "/api/stylist-version", { version: "alpha" })).status === 404);
check("no access: /api/stylist-alpha is 404", (await api(b, "/api/stylist-alpha", { action: "spread", request: "cute" })).status === 404);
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
check("classic answers with the flag off", off.status === 200 && /Stub Navy Denim/.test(off.response), `status ${off.status}`);

check("the owner grants B", (await api(owner, "/api/admin/alpha", { accountId: bId, access: true })).status === 200);
const grantedClassic = await classicOnce();
check("granted but on classic: upstream request byte-identical", grantedClassic.sent === off.sent, `${grantedClassic.sent.length} vs ${off.sent.length} bytes`);
check("granted but on classic: response byte-identical", grantedClassic.response === off.response);
const bGranted = await html(b);
check("granted: the switch appears", /data-testid="alpha-switch"/.test(bGranted));

check("B switches itself to the alpha", (await api(b, "/api/stylist-version", { version: "alpha" })).status === 200);
const onAlpha = await classicOnce();
check("on the alpha, /api/style is still byte-identical upstream", onAlpha.sent === off.sent);
check("on the alpha, /api/style response byte-identical", onAlpha.response === off.response);

check("the owner revokes B", (await api(owner, "/api/admin/alpha", { accountId: bId, access: false })).status === 200);
check("revoking resets B to classic", JSON.stringify(await acct(bId)) === JSON.stringify({ alpha_access: 0, stylist_version: "classic" }));
const bAfter = await html(b);
check("flag off: /stylist HTML identical before grant and after revoke", bAfter === bBefore, `${bBefore.length} vs ${bAfter.length}`);
check("revoked: the alpha route is 404 again", (await api(b, "/api/stylist-alpha", { action: "spread", request: "cute" })).status === 404);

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

await api(owner, "/api/admin/alpha", { accountId: ownerId, access: true });
await owner.goto(`${BASE}/stylist`, { waitUntil: "networkidle" });
const sw = owner.getByTestId("alpha-switch");
check("the owner sees the switch, off", (await sw.getAttribute("aria-checked")) === "false");
await sw.click();
await owner.getByText("How do you want to feel?").waitFor({ timeout: 20000 }).catch(() => {});
check("switching on shows the alpha's first screen", await owner.getByText("How do you want to feel?").isVisible());
check("…and stays on (stored)", (await acct(ownerId)).stylist_version === "alpha");
check("no For control while nothing is tagged (wear-02: it would change nothing)", (await owner.getByTestId("wear-for").count()) === 0);

await owner.getByRole("button", { name: "Cute", exact: true }).click();
if (process.env.SHOTS) await owner.screenshot({ path: `${process.env.SHOTS}/1-ask.png` });
await owner.getByRole("button", { name: /Show me three/ }).click();
await owner.getByTestId("alpha-spread-look").first().waitFor({ timeout: 30000 }).catch(() => {});
const spreadCards = await owner.getByTestId("alpha-spread-look").allInnerTexts();
check("round 1 is a spread of three", spreadCards.length === 3, `${spreadCards.length}`);
check("…ordered Familiar, Stretch, Wild card", /Familiar/i.test(spreadCards[0] ?? "") && /Stretch/i.test(spreadCards[1] ?? "") && /Wild card/i.test(spreadCards[2] ?? ""));
check("…with the New pairing badge (nothing saved yet)", (await owner.getByTestId("alpha-new-pairing").count()) === 3);
const spreadReq = JSON.parse(upstream.at(-1));
check("the spread ran on the quick model", /sonnet/.test(spreadReq.model), spreadReq.model);

const beforeWarmer = upstream.length;
const SHOTS = process.env.SHOTS;
const shot = async (n) => SHOTS && owner.screenshot({ path: `${SHOTS}/${n}.png` });
await shot("2-spread");
await owner.getByTestId("alpha-spread-look").nth(1).click();
await owner.getByRole("button", { name: /Warmer: Stretch/ }).click();
await owner.getByTestId("alpha-piece").first().waitFor({ timeout: 10000 });
check("warmer opens the board on that look, no model call", upstream.length === beforeWarmer && (await owner.getByTestId("alpha-piece").count()) === 3);

await owner.getByTestId("alpha-piece").first().click();
await owner.getByText("Swap for").waitFor({ timeout: 10000 });
await sleep(800);
const sheetText = await owner.locator('[role="dialog"]').innerText();
await shot("5-sheet");
check("tapping a piece offers keep, swaps, and reasons from its tags", /Keep this/.test(sheetText) && /Not this, because/i.test(sheetText) && /No tops today/.test(sheetText), sheetText.replace(/\n/g, " | ").slice(0, 200));
await owner.getByRole("button", { name: /Keep this/ }).click();
const memoryText = await owner.getByTestId("alpha-memory").innerText().catch(() => "");
check("the keep shows in the memory row", /Keep:/.test(memoryText), memoryText);

const beforeRound = upstream.length;
await owner.getByRole("button", { name: /Next round/ }).click();
await owner.waitForFunction(() => /Stub Look/.test(document.body.innerText) && !document.querySelector(".animate-pulse.opacity-60"), null, { timeout: 30000 }).catch(() => {});
await sleep(500);
const roundReq = upstream.slice(beforeRound).map((r) => JSON.parse(r)).at(-1);
check("the next round's prompt carries the KEEP", /KEEP .* — it must be in every look/.test(roundReq?.messages?.[0]?.content?.[0]?.text ?? ""));
check("…and the kept piece is still on the board, ticked", (await owner.locator('[data-testid="alpha-piece"] .ring-accent').count()) === 1);
await shot("6-board");
check("round dots advanced to 3", /Round 3/.test((await owner.getByTestId("alpha-round").getAttribute("aria-label")) ?? ""));

await owner.getByRole("button", { name: "Love it" }).click();
await owner.getByText("Make it yours").waitFor({ timeout: 10000 });
await shot("7-yours");
check("love it leads to Make it yours, all ours", /3 of 3 ours/.test(await owner.getByTestId("alpha-ours").innerText()));
const outfitsBefore = Number((await db.execute({ sql: "select count(*) n from outfits where account_id = ?", args: [ownerId] })).rows[0].n);
await owner.getByRole("button", { name: "Save look" }).click();
await owner.getByTestId("alpha-saved").waitFor({ timeout: 15000 }).catch(() => {});
const outfitsAfter = Number((await db.execute({ sql: "select count(*) n from outfits where account_id = ?", args: [ownerId] })).rows[0].n);
check("save writes one outfit, to the same table classic uses", outfitsAfter === outfitsBefore + 1, `${outfitsBefore} → ${outfitsAfter}`);
await shot("8-saved");
check("the saved screen says rounds and time", /3 rounds/.test(await owner.getByTestId("alpha-saved").innerText()));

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

await owner.getByRole("button", { name: "Done" }).click();
await owner.reload({ waitUntil: "networkidle" });
const forControl = owner.getByTestId("wear-for");
const chips = (await forControl.getByRole("radio").allInnerTexts()).join("|");
check("the For control offers Anything | Work | Not work once she has tagged", chips === "Anything|Work|Not work", chips);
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
await owner.getByRole("button", { name: /Warmer:/ }).click();
await owner.getByTestId("alpha-piece").first().waitFor({ timeout: 10000 });
const swapRes = JSON.parse(
  (await api(owner, "/api/stylist-alpha", { action: "swaps", wear: "work", memory: [], itemId: workIds[0], look: [workIds[0]], limit: 10 })).text,
);
check("Work: swap candidates are work + anytime only", swapRes.ok && swapRes.data.every((p) => admitted.has(p.itemId)), JSON.stringify(swapRes.data?.map((p) => p.name)));
const anySwaps = JSON.parse(
  (await api(owner, "/api/stylist-alpha", { action: "swaps", wear: "any", memory: [], itemId: workIds[0], look: [workIds[0]], limit: 10 })).text,
);
check("…while Any offers the not-for-work top too (negative control)", anySwaps.data.some((p) => !admitted.has(p.itemId)));
const nudgeText = await owner.locator("body").innerText();
check("Work: no nudge a filtered-out piece would need (the other shoe is not for work → no Swap the shoes)", !/Swap the shoes/.test(nudgeText));

// Not work with no top: tag the one not-for-work top Work only.
await api(owner, "/api/items/wear-type", { ids: [await idByName("Burgundy knit")], wearType: "work" });
await owner.getByRole("button", { name: "Start over" }).click();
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
const classicEvents = Number((await db.execute({ sql: "select count(*) n from stylist_events where account_id = ? and version = 'alpha'", args: [bId] })).rows[0].n);
check("…and none of B's classic calls were tagged alpha", classicEvents === 0);

/* ---------------------------------------------------------------- *
 * 5. It falls back
 * ---------------------------------------------------------------- */

broken = true;
await owner.getByRole("button", { name: "Start over" }).click();
await owner.getByRole("button", { name: "Sharp", exact: true }).click();
await owner.getByRole("button", { name: /Show me three/ }).click();
await owner.getByTestId("alpha-fallback").waitFor({ timeout: 30000 }).catch(() => {});
await shot("9-fallback");
check("a failing alpha falls back to classic with one line", await owner.getByTestId("alpha-fallback").isVisible().catch(() => false));
check("…and classic is really there", await owner.locator("#vibe").isVisible().catch(() => false));
check("…and the switch is still on", (await acct(ownerId)).stylist_version === "alpha");
broken = false;

await browser.close();
await done(fails.length ? 1 : 0);
