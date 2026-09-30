/**
 * Work clothes, a filter she states, and a rerun that listens.
 *
 * Dominik, 28 Sep: "she has clothes for specific occasions, and when she later
 * looks for work — there is strict restriction on what she can wear." She had
 * been typing "use Zadig and Voltaire only, that is my work clothes" into the
 * stylist prompt, because nothing else could say it.
 *
 * wear-01    what a garment is FOR: capture and the labeller never GUESS it;
 *            Select mode tags many at once, driven through the SCREEN; the
 *            garment form sets it; the closet filters on it.
 * wear-02    every garment has one — Anytime by default — and the default stays
 *            distinguishable from her answer (wear_type_source, migration 019);
 *            saving the form untouched does not make it hers. The UI is three
 *            quiet controls: a segmented control under Name, the stylist's
 *            segmented "For" (always shown; an option greys out until she has
 *            tagged something for it — wear-03), and
 *            Select as a header action with a two-decision bar, Reset and Undo.
 * stylist-05 Work is a HARD filter: the catalogue the model sees holds only
 *            work + anytime; an answer naming anything else is rejected and
 *            asked again; an empty slot is said, not invented around.
 * stylist-06 Keep / Not this / "What was off?": kept pieces are in the next
 *            look, rejected ones never come back, and ALL of it carries to
 *            every later rerun of the brief — then clears for a new one.
 *
 * A stub model builds its looks from the catalogue it is actually sent, so
 * every assertion about the filter is an assertion about the real prompt.
 * No key needed. Starts its own dev server — stop any other `next dev` first.
 *   node testing/work-filter.mjs
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import sharp from "sharp";
import { createClient } from "@libsql/client";
import { chromium } from "playwright";
import { signIn, TEST_INVITE } from "./session.mjs";

const PORT = 3180;
const STUB_PORT = 4596;
const BASE = `http://localhost:${PORT}`;
const DIR = "/tmp/clother-work-filter";
const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";

const fails = [];
// SHOTS=/some/dir captures the new screens at 430x932 — look before pushing.
const SHOTS = process.env.SHOTS;
const shot = async (name) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- the model: labels photos, and dresses from the catalogue it is sent ----

const prompts = [];
let calls = 0;
const plan = { forceNext: null, dropKeptNext: false };
const GARMENT = {
  name: "Stub navy tee", category: "top", subcategory: "t-shirt", brand: null,
  colors: [{ name: "navy", hex: "#1f2a4a" }], pattern: "solid", material: null,
  formality: 2, warmth: 2, seasons: ["summer"], fit: null, size: null, care: null,
  styleDescription: "A plain navy tee.", uprightRotation: "0", confidence: 0.9,
};

function dress(text) {
  const lines = text.split("\n");
  const catalogue = lines
    .map((l) => l.split(" | "))
    .filter((f) => f.length > 5 && /^[\w-]{12}$/.test(f[0]))
    .map((f) => ({ id: f[0], category: f[2] }));
  const keptAt = lines.findIndex((l) => l.startsWith("She KEPT"));
  const kept = keptAt < 0 ? [] : lines.slice(keptAt + 1).filter((l) => l.startsWith("- ")).map((l) => l.slice(2, 14));
  const pieces = [];
  for (const slot of ["top", "bottom", "shoes"]) {
    const keep = plan.dropKeptNext ? null : catalogue.find((c) => c.category === slot && kept.includes(c.id));
    // Ignoring her Keep means genuinely leaving it out, not landing on it by rotation.
    const options = catalogue.filter(
      (c) => c.category === slot && !(plan.dropKeptNext && kept.includes(c.id)),
    );
    const pick = keep ?? options[calls % Math.max(1, options.length)];
    if (pick) pieces.push({ itemId: pick.id, slot, styleNote: null });
  }
  if (plan.forceNext) {
    pieces[0] = { itemId: plan.forceNext, slot: "top", styleNote: null };
    plan.forceNext = null;
  }
  plan.dropKeptNext = false;
  return { shortfall: null, outfits: [{ name: `Stub look ${calls}`, rationale: "Because.", pieces }] };
}

const stub = createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    calls++;
    const parsed = JSON.parse(body || "{}");
    const text = parsed.messages?.[0]?.content?.map((c) => c.text ?? "").join("\n") ?? "";
    const vision = /Catalogue this garment|photos are all of the same garment/.test(text);
    if (!vision) prompts.push(text);
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        id: `msg_${calls}`, type: "message", role: "assistant", model: "stub",
        content: [{ type: "text", text: JSON.stringify(vision ? GARMENT : dress(text)) }],
        stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
      }),
    );
  });
});
await new Promise((r) => stub.listen(STUB_PORT, "127.0.0.1", r));

// ---- the app ---------------------------------------------------------------

rmSync(DIR, { recursive: true, force: true });
const log = [];
const logText = () => log.join("");
const stamp = `work-filter-${Date.now()}`;
const server = spawn("npx", ["next", "dev", "-p", String(PORT)], {
  env: {
    ...process.env, CLOTHER_DATA_DIR: DIR, CLOTHER_INVITE_CODE: TEST_INVITE,
    CLOTHER_VERSION: stamp, ANTHROPIC_API_KEY: "stub-key",
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${STUB_PORT}`,
  },
  stdio: ["ignore", "pipe", "pipe"], detached: true,
});
server.stdout.on("data", (d) => log.push(String(d)));
server.stderr.on("data", (d) => log.push(String(d)));
async function shutdown(code) {
  try { process.kill(-server.pid, "SIGKILL"); } catch {}
  stub.close();
  process.exit(code);
}
for (let i = 0; i < 120; i++) {
  try { if ((await (await fetch(`${BASE}/api/version`)).json())?.data?.version === stamp) break; } catch {}
  await sleep(1000);
}
await fetch(`${BASE}/api/health`);
const db = createClient({ url: `file:${DIR}/clother.db` });
const wearOf = async (id) =>
  (await db.execute({ sql: "select wear_type from items where id = ?", args: [id] })).rows[0]?.wear_type ?? null;
const sourceOf = async (id) =>
  (await db.execute({ sql: "select wear_type_source from items where id = ?", args: [id] })).rows[0]?.wear_type_source ?? null;
const wearIs = (id, wear, source) =>
  until(async () => ((await wearOf(id)) === wear && (await sourceOf(id)) === source ? true : null), 10000);

// ---- wear-02: the backfill, replayed FROM THE MIGRATION FILE -------------------
{
  const mem = createClient({ url: ":memory:" });
  await mem.execute("create table items (id text primary key, wear_type text)");
  await mem.execute("insert into items values ('untouched', null), ('hers', 'work'), ('hers2', 'anytime')");
  for (const stmt of readFileSync("migrations/019_wear_type_default.sql", "utf8")
    .split("\n").filter((l) => !l.startsWith("--")).join("\n").split(";").map((x) => x.trim()).filter(Boolean)) {
    await mem.execute(stmt);
  }
  const rows = Object.fromEntries(
    (await mem.execute("select id, wear_type, wear_type_source from items")).rows.map((r) => [r.id, `${r.wear_type}/${r.wear_type_source}`]),
  );
  check("019: a garment with no wear type becomes the app's Anytime", rows.untouched === "anytime/default", rows.untouched);
  check("…and one she tagged stays hers, even when she said Anytime", rows.hers === "work/her" && rows.hers2 === "anytime/her", JSON.stringify(rows));
}
async function until(fn, ms = 30000) {
  const end = Date.now() + ms;
  for (;;) {
    // The test reads the server's live database; a read that lands on a
    // write in progress is "not yet", not a failure.
    const v = await fn().catch((err) => {
      if (err?.code === "SQLITE_BUSY") return null;
      throw err;
    });
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(300);
  }
}

const browser = await chromium.launch({ executablePath: EXE });
const page = await (await browser.newContext({ viewport: { width: 430, height: 932 } })).newPage();
await signIn(page, BASE, "work-filter");
const api = async (path, data, method = "POST") => {
  const res = await page.request.fetch(`${BASE}${path}`, { method, data });
  return (await res.json()).data;
};

// ---- the closet --------------------------------------------------------------

const make = async (name, category) => (await api("/api/items", { name, category })).id;
const W1 = await make("Zadig silk shirt", "top");
const W3 = await make("Zadig fine knit", "top");
const W2 = await make("Zadig trousers", "bottom");
const W4 = await make("Zadig pencil skirt", "bottom");
const A1 = await make("Black loafers", "shoes");
const A2 = await make("Nude pumps", "shoes");
const N1 = await make("Band tee", "top");
const N2 = await make("Denim cutoffs", "bottom");
const U1 = await make("Untouched blouse", "top");
const U2 = await make("Old sneakers", "shoes");
const X = await make("Spare cardigan", "outerwear");

// wear-01: what capture and the labeller write.
const png = await sharp({ create: { width: 400, height: 500, channels: 3, background: "#224" } }).jpeg().toBuffer();
await writeFile("/tmp/work-filter.jpg", png);
const up = await page.request.post(`${BASE}/api/images`, {
  multipart: { files: { name: "g.jpg", mimeType: "image/jpeg", buffer: readFileSync("/tmp/work-filter.jpg") } },
});
const captured = (await (await page.request.post(`${BASE}/api/capture`, { data: { imageIds: [(await up.json()).data[0].id] } })).json()).data.item.id;
await until(async () => (await db.execute({ sql: "select label_state from items where id=?", args: [captured] })).rows[0].label_state === "done");
check(
  "a captured, labelled garment is the app's Anytime — the model never guesses it",
  (await wearOf(captured)) === "anytime" && (await sourceOf(captured)) === "default",
  `${await wearOf(captured)}/${await sourceOf(captured)}`,
);
check("…and so is one added with no wear type", (await wearOf(U1)) === "anytime" && (await sourceOf(U1)) === "default");
await api(`/api/items/${captured}`, null, "DELETE");

// Before she has tagged anything, the stylist has no "For" control at all.
await page.goto(`${BASE}/stylist`, { waitUntil: "networkidle" });
// Attached, not visible: the first compile of /stylist can hold the page in
// its loading state past the default wait, and the question here is only
// whether the rendered page carries the control.
await page.locator("#vibe").waitFor({ state: "attached", timeout: 60000 });
// wear-03: hidden read as removed, so it is always there, greyed where it cannot act.
{
  const wf = page.getByTestId("wear-for");
  check("an untagged closet STILL shows the For control", (await wf.count()) === 1);
  check(
    "…with Work and Not work disabled and Everything on",
    (await wf.locator('[data-value="work"]').isDisabled()) &&
      (await wf.locator('[data-value="non_work"]').isDisabled()) &&
      !(await wf.locator('[data-value="any"]').isDisabled()) &&
      (await wf.locator('[aria-checked="true"]').getAttribute("data-value")) === "any",
  );
  const hint = wf.getByTestId("wear-for-hint");
  check("…and a line that says why, and links to Select mode", /Everything is Anytime for now/.test(await hint.innerText()) && (await hint.getAttribute("href")) === "/closet?select=1");
  check("…whose link is a real tap target", (await hint.evaluate((e) => e.getBoundingClientRect().height)) >= 44);
}

// Select mode is a HEADER action, driven through the screen: "Zadig" → Select → Select all → Work only.
await page.goto(`${BASE}/closet?q=Zadig`);
const toggle = page.getByTestId("select-toggle");
check("Select is the header's action", (await toggle.innerText()).trim() === "Select" && (await page.locator("header [data-testid=select-toggle]").count()) === 1);
check("…and the account moved to the subtitle", (await page.locator('header a[href="/account"]').count()) === 1);
await toggle.click();
await page.getByTestId("select-bar").waitFor();
check("selecting: the header says Done", (await page.getByTestId("select-toggle").innerText()).trim() === "Done");
check("…the filter row has nothing pressed for select", (await page.locator(".scroll-row [aria-pressed]").count()) === 0);
check("…and the bar's actions are off with nothing picked", await page.getByTestId("select-bar").getByRole("button", { name: "Work only" }).isDisabled());
await page.getByRole("button", { name: /^Select all 4$/ }).click();
check("the header counts what is picked", /4 selected/.test(await page.getByTestId("selected-count").innerText()));
await shot("1-select-mode");
await page.getByTestId("select-bar").getByRole("button", { name: "Work only", exact: true }).click();
const said = await until(async () => (/4 set to Work only/.test(await page.getByTestId("select-bar").innerText()) ? true : null), 10000);
check("Select mode: search Zadig → Select all → Work only says what it did", Boolean(said));
check(
  "…and all four are Work in the database",
  (await Promise.all([W1, W3, W2, W4].map(wearOf))).every((w) => w === "work"),
);
check("…and marked hers", (await Promise.all([W1, W3, W2, W4].map(sourceOf))).every((w) => w === "her"));
const cardsSayWork = await until(async () => (await page.locator("[data-item-id]").allInnerTexts()).every((t) => /· Work only/.test(t)), 10000);
check("…and on the cards, without a reload", Boolean(cardsSayWork));

// A mistaken tag: Not for work, then Undo puts back exactly what was there.
await page.getByRole("button", { name: /^Select all 4$/ }).click();
await page.getByTestId("select-bar").getByRole("button", { name: "Not for work", exact: true }).click();
await until(async () => ((await wearOf(W1)) === "non_work" ? true : null), 10000);
await page.getByTestId("select-bar").getByRole("button", { name: "Undo" }).click();
check("Undo restores her previous tags", (await until(async () => ((await Promise.all([W1, W3, W2, W4].map(wearOf))).every((w) => w === "work") ? true : null), 10000)) === true);

// Reset to Anytime is the app's default again, not her answer.
await page.goto(`${BASE}/closet?q=Old+sneakers&select=1`);
await api("/api/items/wear-type", { ids: [U2], wearType: "work" });
await page.reload();
await page.getByRole("button", { name: /^Select all 1$/ }).click();
await page.getByTestId("select-bar").getByRole("button", { name: "Reset to Anytime" }).click();
check("Reset to Anytime returns a garment to the DEFAULT", (await wearIs(U2, "anytime", "default")) === true, `${await wearOf(U2)}/${await sourceOf(U2)}`);

// Work tagged, nothing Not for work yet: only that option greys out, and the line names it.
await page.goto(`${BASE}/stylist`, { waitUntil: "networkidle" });
{
  const wf = page.getByTestId("wear-for").filter({ visible: true });
  await wf.waitFor({ timeout: 60000 });
  check(
    "with only Work tagged, Work is enabled and Not work is still greyed",
    !(await wf.locator('[data-value="work"]').isDisabled()) && (await wf.locator('[data-value="non_work"]').isDisabled()),
  );
  check("…and the line names only the missing one", /^Tag pieces Not for work in your Closet to use it\.$/.test((await wf.getByTestId("wear-for-hint").innerText()).trim()));
}
await api("/api/items/wear-type", { ids: [A1, A2], wearType: "anytime" });
await api("/api/items/wear-type", { ids: [N1, N2], wearType: "non_work" });
const stranger = await api("/api/items/wear-type", { ids: ["notmygarment"], wearType: "work" });
check("the bulk route touches nothing outside her closet", stranger.updated === 0);

// The garment form: a segmented control under Name, Anytime by default, hers only once changed.
await page.goto(`${BASE}/closet/${X}`);
const wornFor = page.getByTestId("worn-for");
await wornFor.waitFor();
const wornValue = () => wornFor.locator('[aria-checked="true"]').getAttribute("data-value");
const order = await page.evaluate(() => {
  const all = [...document.querySelectorAll("label, span.label, select, button")];
  const at = (pred) => all.findIndex(pred);
  return {
    name: at((e) => e.textContent?.trim() === "Name"),
    wear: at((e) => e.closest?.('[data-testid="worn-for"]') !== null),
    category: at((e) => e.textContent?.trim() === "Category"),
  };
});
check("Worn for sits after Name and before Category", order.name < order.wear && order.wear < order.category, JSON.stringify(order));
const wearTop = await wornFor.evaluate((e) => e.getBoundingClientRect().top);
check("…and on screen without scrolling", wearTop > 0 && wearTop < 932 - 120, `${Math.round(wearTop)}px`);
check("an untouched garment opens on Anytime", (await wornValue()) === "anytime");
check(
  "…with a spectrum of options that say what they restrict",
  (await wornFor.getByRole("radio").allInnerTexts()).join("|") === "Work only|Anytime|Not for work",
);
check("…in one row, the Formality control's height", (await wornFor.evaluate((e) => e.getBoundingClientRect().height)) < 60);
await shot("2-garment-worn-for-default");
// Save without touching it: the default must not become hers.
await page.getByRole("button", { name: /save changes/i }).click();
await sleep(1500);
check("saving WITHOUT touching it leaves the default the app's", (await wearIs(X, "anytime", "default")) === true, `${await wearOf(X)}/${await sourceOf(X)}`);

await page.goto(`${BASE}/closet/${X}`);
await wornFor.locator('[data-value="work"]').click();
await shot("2-garment-worn-for");
await page.getByRole("button", { name: /save changes/i }).click();
check("the garment form sets Work only, as hers", (await wearIs(X, "work", "her")) === true);
await page.goto(`${BASE}/closet/${X}`);
check("…and reopens on it", (await wornValue()) === "work");
await wornFor.locator('[data-value="anytime"]').click();
check("…tapping a chosen segment does not clear it", (await wornValue()) === "anytime");
await page.getByRole("button", { name: /save changes/i }).click();
check("…and choosing Anytime is hers too, not the default", (await wearIs(X, "anytime", "her")) === true);

await page.goto(`${BASE}/closet?wear=work`);
const workCards = await page.locator('a[href^="/closet/"]').count();
await shot("3-closet-work-filter");
check("the closet's Work chip shows only work garments", workCards === 4, `${workCards} cards`);

// ---- stylist-05 ---------------------------------------------------------------

const idsIn = (text) => new Set(text.split("\n").map((l) => l.split(" | ")[0]).filter((s) => /^[\w-]{12}$/.test(s)));
const style = (body) => api("/api/style", { action: "suggest", request: "office day", ...body });

let r = await style({ wear: "work" });
const sentWork = idsIn(prompts.at(-1));
const allowed = new Set([W1, W3, W2, W4, A1, A2, U1, U2, X]);
check("Work: the model is sent only work + anytime garments", [...sentWork].every((id) => allowed.has(id)) && sentWork.size === 9, [...sentWork].join(","));
check("…non-work never reaches it", ![N1, N2].some((id) => sentWork.has(id)));
check("…and the untouched ones do, as the default Anytime he chose", [U1, U2].every((id) => sentWork.has(id)));
check("…and is told why", /This is for WORK/.test(prompts.at(-1)));
check("…and the look it returns is all work", r.outfits[0]?.pieces.every((p) => allowed.has(p.itemId)), JSON.stringify(r.outfits[0]?.pieces));

const before = calls;
plan.forceNext = N1;
r = await style({ wear: "work" });
check("an answer naming a non-work piece is REJECTED, not trimmed", !r.outfits.some((o) => o.pieces.some((p) => p.itemId === N1)));
check("…and asked again", calls - before === 2, `${calls - before} calls`);
check("…and says so in the log", /\[style\] rejected=1 reason=rules/.test(logText()));

r = await style({ wear: "any" });
check("Any: non-work garments are in too", [N1, N2].every((id) => idsIn(prompts.at(-1)).has(id)));

await api("/api/items/wear-type", { ids: [A1, A2, U2], wearType: "non_work" });
r = await style({ wear: "work" });
check("a slot the filter empties is said: no work shoes", JSON.stringify(r.wearGaps) === '["shoes"]', JSON.stringify(r.wearGaps));
await api("/api/items/wear-type", { ids: [A1, A2, U2], wearType: "anytime" });

await page.goto(`${BASE}/stylist`);
// Visible only: mid-navigation the outgoing and incoming trees can both carry
// the testid, and a bare getByTestId then resolves to two hidden elements.
const forControl = page.getByTestId("wear-for").filter({ visible: true });
await forControl.waitFor({ timeout: 60000 }); // a cold /stylist compile can exceed the default
const opts = (await forControl.getByRole("radio").allInnerTexts()).join("|");
check("once she has tagged, the Use clothes from control offers Everything | Work | Not work", opts === "Everything|Work|Not work", opts);
check("…it defaults to Everything", (await forControl.locator('[aria-checked="true"]').getAttribute("data-value")) === "any");
check("…both options live, and the line gone", (await forControl.getByRole("radio").evaluateAll((els) => els.every((e) => !e.disabled))) && (await forControl.getByTestId("wear-for-hint").count()) === 0);
const [forTop, exTop] = await Promise.all([
  forControl.evaluate((e) => e.getBoundingClientRect().top),
  page.getByRole("button", { name: "Dress me" }).evaluate((e) => e.getBoundingClientRect().top),
]);
check("…and sits above Dress me, under the request", forTop < exTop);
check("…and is not a chip", (await forControl.locator(".chip").count()) === 0);
await shot("0-stylist-for");

// ---- stylist-06, through the screen --------------------------------------------

await forControl.locator('[data-value="work"]').click();
await page.locator("#vibe").fill("office day");
await page.getByRole("button", { name: "Dress me" }).click();
await page.locator("[data-piece]").first().waitFor({ timeout: 30000 });
const firstLook = await page.locator("[data-piece]").evaluateAll((els) => els.map((e) => e.getAttribute("data-piece")));
const [keepId, rejectId] = firstLook; // the top, the bottom
check("the collapsed request says what it is for", /office day · Work clothes/.test(await page.getByRole("button", { name: /Change/ }).innerText()));
await page.locator(`[data-piece="${keepId}"]`).click();
await page.locator(`[data-piece="${rejectId}"]`).click();
await page.locator(`[data-piece="${rejectId}"]`).click();
check("tap cycles: Keep", (await page.locator(`[data-piece="${keepId}"]`).getAttribute("data-mark")) === "keep");
check("…tap twice: Not this", (await page.locator(`[data-piece="${rejectId}"]`).getAttribute("data-mark")) === "reject");
await page.getByTestId("what-was-off").getByRole("button", { name: "Too formal" }).click();
await shot("4-stylist-look-marked");
await page.getByTestId("what-was-off").scrollIntoViewIfNeeded();
await shot("5-stylist-what-was-off");

const beforeRerun = calls;
plan.dropKeptNext = true; // the first answer ignores her Keep, and must be refused
await page.getByTestId("try-with-feedback").click();
await until(async () => (calls - beforeRerun >= 2 ? true : null), 30000);
await page.locator("[data-piece]").first().waitFor();
await sleep(500);
const rerunPrompt = prompts.at(-1);
check("the rerun tells the model what she kept", rerunPrompt.includes(`She KEPT`) && rerunPrompt.includes(`- ${keepId}:`));
check("…and what was off, under its own heading", /this is her critique, not a new request/.test(rerunPrompt) && /Too formal/.test(rerunPrompt));
check("…and the rejected piece is gone from the catalogue", !idsIn(rerunPrompt).has(rejectId));
const secondLook = await page.locator("[data-piece]").evaluateAll((els) => els.map((e) => e.getAttribute("data-piece")));
check("a look missing her Keep was refused and asked again", calls - beforeRerun === 2, `${calls - beforeRerun} calls`);
check("the next look HAS her kept piece, still marked Keep", secondLook.includes(keepId) && (await page.locator(`[data-piece="${keepId}"]`).getAttribute("data-mark")) === "keep");
check("…and not the one she said no to", !secondLook.includes(rejectId));
check("the log carries counts only", /\[style\] rerun keep=1 reject=1 note=yes/.test(logText()) && !/Too formal/.test(logText()));

await page.getByRole("button", { name: "Try another", exact: true }).click();
await until(async () => (prompts.at(-1) !== rerunPrompt ? true : null), 30000);
const third = prompts.at(-1);
check("EVERY later rerun still carries it: kept, note, and the rejected piece gone", third.includes(`- ${keepId}:`) && /Too formal/.test(third) && !idsIn(third).has(rejectId));
check("…and the Work filter stayed set", /This is for WORK/.test(third));

await page.locator("[data-piece]").first().waitFor();
await page.getByRole("button", { name: /Change/ }).click();
await page.locator("#vibe").fill("dinner out");
await page.getByRole("button", { name: "Dress me" }).click();
await until(async () => (/dinner out/.test(prompts.at(-1)) ? true : null), 30000);
check("a NEW brief starts clean", !/She KEPT|her critique/.test(prompts.at(-1)) && idsIn(prompts.at(-1)).has(rejectId));

// ---- alpha-01 part 2: what the stylist records, and what it must not ----------

await page.locator("[data-piece]").first().waitFor();
await page.getByRole("button", { name: /save to my outfits/i }).first().click();
await page.getByRole("link", { name: /saved/i }).first().waitFor({ timeout: 15000 });
await sleep(500);
const events = (
  // Styling sessions only: signing up now records which stylist the account
  // is on (version.switch, beta-default), and that is not part of a brief.
  await db.execute("select session_id, version, event, round, looks, keep, reject, ms from stylist_events where event != 'version.switch' order by id")
).rows;
const sessions = [...new Set(events.map((e) => e.session_id))];
const first = events.filter((e) => e.session_id === sessions[0]);
const trail = first.map((e) => `${e.event}@${e.round}`).join(" ");
check(
  "the first brief is recorded round by round, and its abandonment",
  /^session\.start@1 round\.shown@1 round\.reaction@2 round\.shown@2 round\.reaction@3 round\.shown@3 session\.abandon@3$/.test(trail),
  trail,
);
const reaction = first.find((e) => e.event === "round.reaction");
check("…a reaction carries COUNTS: keep 1, reject 1", Number(reaction?.keep) === 1 && Number(reaction?.reject) === 1);
check("…every event is tagged classic", events.every((e) => e.version === "classic"));
check("…and ms only ever grows", first.every((e, i) => i === 0 || Number(e.ms) >= Number(first[i - 1].ms)));
const second = events.filter((e) => e.session_id === sessions[1]);
check("the new brief is a new session, and her save is recorded", second.some((e) => e.event === "session.start") && second.some((e) => e.event === "look.saved"));
const columns = (await db.execute("pragma table_info(stylist_events)")).rows.map((r) => r.name);
check(
  "the table has no room for words: no garment names, no request, no note",
  columns.join(",") === "id,account_id,session_id,version,event,round,looks,keep,reject,ms,created_at",
  columns.join(","),
);
check("…and nothing she typed reached it", !JSON.stringify(events).match(/office|dinner|formal/i));

// ---- cost-01: every call is a row, and the rows hold no words -----------------
const calls_ = (await db.execute("select feature, model, ok, input_tokens, output_tokens from model_calls")).rows;
const byFeature = (f) => calls_.filter((r) => r.feature === f);
check("every stylist call is a cost row, on the quick model", byFeature("style_quick").length === prompts.length && byFeature("style_quick").every((r) => r.model === "claude-sonnet-5-5"), `${byFeature("style_quick").length} rows, ${prompts.length} calls`);
check("the capture's label is a cost row, on the label model", byFeature("label").length >= 1 && byFeature("label").every((r) => r.model === "claude-opus-5-5"));
check("…with the tokens the API reported", byFeature("style_quick").every((r) => Number(r.input_tokens) === 1 && Number(r.output_tokens) === 1));
const costCols = (await db.execute("pragma table_info(model_calls)")).rows.map((r) => r.name).join(",");
check("the cost table has no room for a prompt or an answer", costCols === "id,account_id,feature,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,ms,ok,created_at", costCols);

await browser.close();
if (fails.length) console.log(logText().split("\n").filter((l) => /\[style\]|rror/.test(l)).slice(-20).join("\n"));
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
await shutdown(fails.length ? 1 : 0);
