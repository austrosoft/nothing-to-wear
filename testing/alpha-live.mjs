/**
 * The stylist, clicked through by a thumb, against a server with a REAL model.
 *
 *   node testing/alpha-live.mjs <base-url> <email> <password>
 *   OUT=/tmp/alpha-live  KEEP=1  (keep the outfit it saves; default deletes it)
 *
 * testing/alpha.mjs proves the behaviour against a stub. This proves the same
 * screens resolve against a real deployment, where every spread and every
 * "More like this" is a paid model call. So the walk is budgeted: about seven
 * paid calls, counted by intercepting /api/stylist-alpha, and the run aborts
 * (the request is refused before it leaves the browser) past CAP. Only
 * `spread` and `round` reach the model; `swaps`, `closet`, `swap`, `remove`,
 * `save` and `delight` are database reads and writes, counted separately.
 *
 * Every step prints PASS / FAIL / SKIP and what it saw, and leaves a 430x932
 * screenshot in OUT. A failing step never stops the run; later steps that
 * needed its screen fail on their own, saying what was there instead.
 *
 * The wear-log step writes notes to the account it signs in as — and those
 * notes become quick-pick chips on EVERY outfit of that account. So the outfit
 * it saved is deleted at the end (its wears cascade), unless KEEP=1.
 */
import { mkdirSync, existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const [BASE_ARG, EMAIL, PASSWORD] = process.argv.slice(2);
if (!BASE_ARG || !EMAIL || !PASSWORD) {
  console.error("usage: node testing/alpha-live.mjs <base-url> <email> <password>");
  process.exit(2);
}
const BASE = BASE_ARG.replace(/\/+$/, "");
const OUT = process.env.OUT || "/tmp/alpha-live";
const KEEP = process.env.KEEP === "1";
/** Paid calls this walk means to make is ~7; this is the hard stop. */
const CAP = 25;
/** A real spread benches at a few seconds and can take far longer on a bad day. */
const MODEL_TIMEOUT = 150_000;
const PAID = new Set(["spread", "round"]);

mkdirSync(OUT, { recursive: true });
// Last run's shots only — named exactly as this script names them, nothing else.
for (const f of readdirSync(OUT)) if (/^\d{2}-\d+-[a-z0-9-]*\.png$/.test(f)) rmSync(join(OUT, f));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = Date.now().toString(36).slice(-4);

/* ------------------------------ bookkeeping ------------------------------ */

const results = [];
let stepNo = 0;
let shotNo = 0;
let page;
const clip = (s, n = 160) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

async function shot(label) {
  shotNo++;
  const file = join(OUT, `${String(shotNo).padStart(2, "0")}-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 50)}.png`);
  try {
    await page.screenshot({ path: file });
  } catch {
    // A screenshot is evidence, never a reason to fail a step.
  }
  return file;
}

function record(status, name, seen) {
  results.push({ status, name, seen });
  console.log(`${status.padEnd(4)}  ${name}${seen ? ` — ${clip(seen, 240)}` : ""}`);
}

/** One assertion inside a step: printed, recorded, screenshotted. */
async function check(name, ok, seen = "") {
  record(ok ? "PASS" : "FAIL", name, seen);
  await shot(`${stepNo}-${name}`);
  return ok;
}

/** A step never throws: a timeout or a missing element is a FAIL line. */
async function step(title, fn, { stylist = true } = {}) {
  stepNo++;
  console.log(`\n── ${stepNo}. ${title}`);
  if (aborted) {
    record("SKIP", title, `run aborted: ${aborted}`);
    return;
  }
  // No stylist on this server: say so once per step instead of timing out.
  if (stylist && stylistDown) {
    record("FAIL", title, `stylist unavailable: ${stylistDown}`);
    return;
  }
  try {
    await fn();
  } catch (err) {
    record("FAIL", title, `threw: ${clip(err?.message ?? err, 300)}`);
    await shot(`${stepNo}-threw`);
  }
}

/* ------------------------------ the meter ------------------------------ */

let paidCalls = 0;
let freeCalls = 0;
let aborted = null;
/** The last spread/round answer, so step 6 can read item ids, not pixels. */
let lastAnswer = null;

async function meter(p) {
  await p.route("**/api/stylist-alpha", async (route) => {
    let action = "?";
    try {
      action = route.request().postDataJSON()?.action ?? "?";
    } catch {}
    if (PAID.has(action)) {
      if (paidCalls + 1 > CAP) {
        aborted = aborted ?? `paid stylist calls would exceed ${CAP}`;
        console.log(`ABORT  refusing paid call #${paidCalls + 1} (${action}) — over the cap of ${CAP}`);
        return route.abort("blockedbyclient");
      }
      paidCalls++;
      console.log(`      [meter] paid call #${paidCalls}: ${action}`);
    } else {
      freeCalls++;
    }
    return route.continue();
  });
  p.on("response", async (r) => {
    if (!r.url().includes("/api/stylist-alpha")) return;
    let action;
    try {
      action = r.request().postDataJSON()?.action;
    } catch {}
    if (!PAID.has(action)) return;
    try {
      const body = await r.json();
      if (body?.ok) lastAnswer = body.data;
    } catch {}
  });
}

/* ------------------------------ helpers ------------------------------ */

const tid = (id) => page.getByTestId(id);
const visible = (loc) => loc.first().isVisible().catch(() => false);
const text = (loc) => loc.first().innerText({ timeout: 3000 }).catch(() => "");
const dialog = (label) => page.locator(`[role="dialog"][aria-label="${label}"]`);

/** Whether the stylist can answer at all on this server (no key → a card). */
let stylistDown = null;

/**
 * Click something that makes a PAID call, and wait for the model's answer to
 * land on screen. Returns what happened, never throws.
 */
async function paid(click) {
  if (aborted) return { ok: false, why: `aborted: ${aborted}` };
  if (stylistDown) return { ok: false, why: stylistDown };
  const t0 = Date.now();
  const before = paidCalls;
  const response = page
    .waitForResponse(
      (r) => {
        if (!r.url().includes("/api/stylist-alpha")) return false;
        try {
          return PAID.has(r.request().postDataJSON()?.action);
        } catch {
          return false;
        }
      },
      { timeout: MODEL_TIMEOUT },
    )
    .catch(() => null);
  await click();
  const r = await response;
  // The screen swaps the wait out once React has the answer.
  await page
    .waitForFunction(() => !document.querySelector('[data-testid="alpha-waiting"]'), null, { timeout: 15000 })
    .catch(() => {});
  await sleep(400);
  const ms = Date.now() - t0;
  if (paidCalls === before) return { ok: false, why: aborted ? `aborted: ${aborted}` : "no paid request left the page", ms };
  if (await visible(tid("alpha-fallback"))) {
    const said = await text(tid("alpha-fallback"));
    return { ok: false, why: `failure card: ${clip(said)} (HTTP ${r?.status() ?? "none"})`, ms };
  }
  if (!r) return { ok: false, why: `no answer within ${MODEL_TIMEOUT / 1000}s`, ms };
  return { ok: r.ok(), why: `HTTP ${r.status()} in ${(ms / 1000).toFixed(1)}s`, ms };
}

/** After a failure card, Try again puts the stylist back on its ask screen. */
async function recover() {
  if (await visible(tid("alpha-fallback"))) {
    await tid("alpha-retry").click().catch(() => {});
    await sleep(500);
  }
}

const spreadCount = () => tid("alpha-spread-look").count();
const exploringName = async () => (await text(tid("alpha-exploring"))).split("\n")[0].replace(/^Exploring:\s*/, "").trim();
const memoryText = () => text(tid("alpha-memory"));

/** Pick a card of the three and open it on the board — free, no model call. */
async function explore(i = 0) {
  const cards = tid("alpha-spread-look");
  await cards.nth(i).locator("button[aria-pressed]").click();
  await tid("alpha-go").waitFor({ state: "visible", timeout: 5000 });
  await tid("alpha-go").click();
  await tid("alpha-exploring").waitFor({ timeout: 10000 });
}

/** Type into the full-screen text layer (LongText / ShortText) and accept. */
async function typeInLayer(value) {
  const layer = page.locator("[data-text-editor]");
  await layer.waitFor({ timeout: 5000 });
  const field = layer.locator("textarea, input").first();
  await field.fill(value);
  if ((await field.evaluate((el) => el.tagName)) === "INPUT") await field.press("Enter");
  else await layer.getByRole("button", { name: /^Back$/ }).click();
  await layer.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
}

/* ------------------------------ the walk ------------------------------ */

const EXE = process.env.CHROME || ["/opt/pw-browsers/chromium", "/opt/pw-browsers/chromium-1194/chrome-linux/chrome"].find((p) => existsSync(p));
// Behind the session's TLS-re-terminating proxy, trust that proxy's CA only (by SPKI), never all certificates.
const PROXY_ARGS = process.env.HTTPS_PROXY && process.env.PROXY_CA_SPKI ? { proxy: { server: process.env.HTTPS_PROXY }, args: [`--ignore-certificate-errors-spki-list=${process.env.PROXY_CA_SPKI}`] } : {};
const browser = await chromium.launch({ ...(EXE ? { executablePath: EXE } : {}), ...PROXY_ARGS });
const context = await browser.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
page = await context.newPage();
// Anything that is not a model call is on screen in well under this.
page.setDefaultTimeout(10000);
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(clip(String(e), 200)));
await meter(page);

console.log(`alpha-live against ${BASE} as ${EMAIL} · screenshots in ${OUT} · cap ${CAP} paid calls`);

let savedOutfit = null;
const REQUEST_1 = "relaxed for a weekend coffee with friends";

await step("Sign in and open the stylist", async () => {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.locator("#email").fill(EMAIL);
  await page.locator("#password").fill(PASSWORD);
  await Promise.all([
    page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }).catch(() => {}),
    page.getByRole("button", { name: /^sign in$/i }).click(),
  ]);
  const signedIn = !new URL(page.url()).pathname.startsWith("/login");
  await check("signed in", signedIn, signedIn ? `landed on ${new URL(page.url()).pathname}` : `still on login: ${clip(await text(page.locator("form")))}`);
  if (!signedIn) {
    aborted = "could not sign in";
    return;
  }
  await page.goto(`${BASE}/stylist`, { waitUntil: "domcontentloaded" });
  await page
    .locator('#alpha-feeling, [data-testid="alpha-needs-key"], [data-testid="alpha-fallback"]')
    .first()
    .waitFor({ timeout: 30000 })
    .catch(() => {});
  if (await visible(tid("alpha-needs-key"))) stylistDown = "server has no ANTHROPIC_API_KEY (the 'needs an API key' card)";
  else if (!(await visible(page.locator("#alpha-feeling")))) stylistDown = `no ask screen: ${clip(await text(page.locator("body")))}`;
  await check("the stylist's ask screen renders", !stylistDown, stylistDown ?? "\"How do you want to feel?\" with Show me three");
}, { stylist: false });

await step("A request gives a spread of three", async () => {
  await page.locator("#alpha-feeling").fill(REQUEST_1);
  const cta = tid("alpha-show-three");
  await check("Show me three is enabled once there is a request", await cta.isEnabled(), clip(await text(cta)));
  const r = await paid(() => cta.click());
  const n = await spreadCount();
  const names = (await tid("alpha-spread-look").allInnerTexts()).map((t) => clip(t.split("\n").find((l) => l && !/^(safe|familiar|stretch|wild card|new pairing)$/i.test(l.trim())), 40));
  await check("three looks come back", r.ok && n === 3, `${r.why}; ${n} cards${names.length ? `: ${names.join(" | ")}` : ""}`);
  await check("the request line echoes what was asked", (await text(tid("alpha-request"))).toLowerCase().includes("weekend coffee"), clip(await text(tid("alpha-request"))));
});

let boardA = null;
let sigA = null;
let sigB = null;
let adjusted = false;
/** What is on the board: each piece's photo alt, plus any emptied slot. */
const boardSig = async () =>
  [
    ...(await page.locator('[data-testid="alpha-piece"] img').evaluateAll((els) => els.map((e) => e.getAttribute("alt")))),
    ...(await tid("alpha-empty-slot").allInnerTexts()).map((t) => t.split("\n")[0]),
  ].join(", ");
await step("Explore a look; swap a piece, remove a piece, 'Not this' with two of her own reasons, More like this", async () => {
  await explore(0);
  boardA = await exploringName();
  const pieces = await tid("alpha-piece").count();
  await check("Explore this outfit opens the board", pieces > 0, `Exploring: ${boardA} · ${pieces} pieces`);

  // Swap: Swap a piece → Which piece? → the piece → one of its swaps.
  let swapped = null;
  for (let i = 0; i < pieces && !swapped; i++) {
    await tid("alpha-swap-mode").click();
    const which = dialog("Which piece?");
    await which.waitFor({ timeout: 5000 });
    const rows = which.getByTestId("alpha-which-piece");
    const name = clip((await rows.nth(i).innerText()).split("\n")[0], 60);
    await rows.nth(i).click();
    const sheet = page.locator('[role="dialog"]').filter({ has: page.getByTestId("alpha-swap-for") });
    await sheet.waitFor({ timeout: 5000 });
    await page
      .locator('[data-testid="alpha-swap-option"], [data-testid="alpha-swap-for"] >> text=Nothing else in your closet')
      .first()
      .waitFor({ timeout: 15000 })
      .catch(() => {});
    const options = sheet.getByTestId("alpha-swap-option");
    if (await options.count()) {
      const into = await options.first().locator("img").getAttribute("alt").catch(() => null);
      await options.first().click();
      swapped = { from: name, into: into ?? "(no photo)" };
    } else {
      await page.keyboard.press("Escape");
      await sleep(300);
    }
  }
  await sleep(400);
  await check(
    "Swap a piece: the piece is replaced in place, marked yours, with a way back",
    Boolean(swapped) && (await tid("alpha-undo").count()) > 0 && (await page.locator('[data-testid="alpha-piece"] >> text=yours').count()) > 0,
    swapped ? `${swapped.from} → ${swapped.into}` : "no piece on the board had a swap to offer",
  );

  // Remove: from the same list, a piece that is not the one just swapped in.
  const before = await tid("alpha-piece").count();
  await tid("alpha-swap-mode").click();
  const which = dialog("Which piece?");
  await which.waitFor({ timeout: 5000 });
  const names = (await which.getByTestId("alpha-which-piece").allInnerTexts()).map((t) => t.split("\n")[0].trim());
  let target = names.length - 1;
  while (target > 0 && swapped && names[target] === swapped.into) target--;
  const removes = which.getByTestId("alpha-which-remove");
  if (!(await removes.count())) {
    await check("Remove a piece leaves an empty slot", false, "no × Remove offered (a one-piece look?)");
    await page.keyboard.press("Escape");
  } else {
    await removes.nth(target).click();
    await sleep(400);
    const after = await tid("alpha-piece").count();
    const empty = await tid("alpha-empty-slot").count();
    await check(
      "Remove a piece leaves an empty slot and a 'No …' in So far",
      after === before - 1 && empty >= 1 && /\bNo /.test(await memoryText()),
      `removed ${names[target]}; pieces ${before} → ${after}; empty slot: ${clip(await text(tid("alpha-empty-slot")), 40)}; So far: ${clip(await memoryText(), 80)}`,
    );
  }

  // Not this, because… + Other, twice — her own words, each its own chip.
  await tid("alpha-piece").first().click();
  const because = tid("alpha-because");
  await because.waitFor({ timeout: 5000 });
  const reasons = [`too shiny for daytime ${stamp}`, `wrong length ${stamp}`];
  for (const r of reasons) {
    await tid("alpha-because-add").click();
    await typeInLayer(r);
    await sleep(200);
  }
  const chips = await tid("alpha-because-other").allInnerTexts();
  await check("'+ Other' twice: two chips of her own words wait on the sheet", chips.length === 2, chips.map((c) => clip(c, 40)).join(" | "));
  await tid("alpha-because-go").click();
  await sleep(400);
  const so = await memoryText();
  await check("…and committing them puts both in So far", reasons.every((r) => so.includes(r.slice(0, 20))), `So far: ${clip(so, 200)}`);

  // More like this — paid. The board's pieces, not its name, say whether it
  // changed: a round keeps the look's name more often than not.
  sigA = await boardSig();
  await tid("alpha-adjust").click();
  const adjust = dialog("More like this");
  await adjust.waitFor({ timeout: 5000 });
  const nudge = adjust.locator("button[aria-pressed]").first();
  const nudgeName = (await nudge.count()) ? clip(await nudge.innerText(), 30) : null;
  if (nudgeName) await nudge.click();
  const r = await paid(() => tid("alpha-adjust-go").click());
  sigB = await boardSig();
  const notice = await text(page.locator(".card", { hasText: /every close variation|Nothing close to this look/ }));
  adjusted = r.ok && !notice && sigB !== sigA;
  await check(
    "More like this: a new look on the board (or an honest 'nothing close')",
    r.ok && (await tid("alpha-piece").count()) > 0 && (adjusted || Boolean(notice)),
    `${r.why}; nudge ${nudgeName ?? "none"}; [${sigA}] → [${sigB}]${notice ? `; notice: ${clip(notice, 80)}` : ""}`,
  );
});

await step("‹ › back and forward through the brief (no model call)", async () => {
  const paidBefore = paidCalls;
  const back = tid("alpha-history-back");
  const fwd = tid("alpha-history-forward");
  // History is [three, look A (with her edits), look B] — or, when More like
  // this found nothing close, just [three, look A] with a notice.
  if (adjusted) {
    await back.click();
    await sleep(400);
    const a = await boardSig();
    await check("‹ once: the look before More like this, edits and all", a === sigA, `[${a}], expected [${sigA}]`);
  } else {
    record("SKIP", "‹ to the look before More like this", "More like this added no new look, so there is none to go back past");
  }
  await back.click();
  await sleep(400);
  await check("‹ again: the three", (await spreadCount()) === 3, `${await spreadCount()} cards`);
  await fwd.click();
  await sleep(400);
  const a2 = await boardSig();
  let b2 = a2;
  if (adjusted) {
    await fwd.click();
    await sleep(400);
    b2 = await boardSig();
  }
  const end = adjusted ? sigB : sigA;
  await check(
    "› forward to where she was, and › is then greyed",
    a2 === sigA && b2 === end && (await fwd.isDisabled()),
    `[${a2}]${adjusted ? ` → [${b2}]` : ""}; forward disabled: ${await fwd.isDisabled()}`,
  );
  await check("…and none of that spent a model call", paidCalls === paidBefore, `${paidCalls - paidBefore} paid calls`);
});

await step("None of these, try again — a chip and her own words", async () => {
  if (await visible(tid("alpha-back-to-three"))) await tid("alpha-back-to-three").click();
  await sleep(400);
  if ((await spreadCount()) !== 3) {
    await check("on the three", false, `no spread on screen: ${clip(await text(page.locator("main, body")), 120)}`);
    return;
  }
  await tid("alpha-none").click();
  const sheet = dialog("What was off? We'll try three new ones");
  await sheet.waitFor({ timeout: 5000 });
  const chip = sheet.getByRole("button", { name: "Too safe", exact: true });
  await chip.click();
  await sheet.locator('[data-field="or-say-it"]').click();
  const note = `no jeans today ${stamp}`;
  await typeInLayer(note);
  await check(
    "the What-was-off sheet holds a picked chip and her note",
    (await chip.getAttribute("aria-pressed")) === "true" && (await text(sheet.locator('[data-field="or-say-it"]'))).includes(note),
    `Too safe pressed; note field: ${clip(await text(sheet.locator('[data-field="or-say-it"]')), 60)}`,
  );
  const r = await paid(() => sheet.getByRole("button", { name: "Show three new ones", exact: true }).click());
  const so = await memoryText();
  await check(
    "three new looks, and So far carries both",
    r.ok && (await spreadCount()) === 3 && so.includes("Too safe") && so.includes(note.slice(0, 20)),
    `${r.why}; ${await spreadCount()} cards; So far: ${clip(so, 160)}`,
  );
});

await step("Tap the request to start over; then Forget it", async () => {
  await tid("alpha-request").click();
  await page.locator("#alpha-feeling").waitFor({ timeout: 5000 });
  const filled = await page.locator("#alpha-feeling").inputValue();
  await check(
    "the request line opens the ask screen, filled in, with a way back",
    filled === REQUEST_1 && (await visible(page.getByText("New request", { exact: true }))),
    `field: "${clip(filled, 60)}"`,
  );
  await tid("alpha-history-forward").click(); // "Back to your looks"
  await sleep(400);
  await check("…and › Back to your looks returns without a call", (await spreadCount()) === 3, `${await spreadCount()} cards`);

  await tid("alpha-request").click();
  await page.locator("#alpha-feeling").fill("sharp but comfortable for a gallery");
  const r = await paid(() => tid("alpha-show-three").click());
  await check(
    "a new brief: three looks, So far cleared, no way forward",
    r.ok && (await spreadCount()) === 3 && !(await visible(tid("alpha-memory"))) && (await tid("alpha-history-forward").isDisabled()),
    `${r.why}; ${await spreadCount()} cards; So far: ${clip(await memoryText(), 80) || "(none)"}`,
  );

  if ((await spreadCount()) === 0) return;
  await explore(1);
  await tid("alpha-new").click();
  const sheet = dialog("What was off? We'll try three new ones");
  await sheet.waitFor({ timeout: 5000 });
  const r2 = await paid(() => sheet.getByRole("button", { name: /^Skip, just show three new ones$/ }).click());
  await check(
    "Forget it, show me three different new looks: three, and history starts over",
    r2.ok && (await spreadCount()) === 3 && (await tid("alpha-history-forward").isDisabled()),
    `${r2.why}; ${await spreadCount()} cards`,
  );
});

await step("For: Work, then a spread of work-or-anytime pieces", async () => {
  await tid("alpha-request").click();
  await page.locator("#alpha-feeling").waitFor({ timeout: 5000 });
  const work = page.locator('[data-testid="wear-for"] [data-value="work"]');
  const off = (await work.isDisabled().catch(() => false)) || (await work.getAttribute("aria-disabled")) === "true";
  if (off) {
    record("SKIP", "Work is greyed on this closet — nothing tagged Work only", clip(await text(tid("wear-for-hint")), 120));
    await shot(`${stepNo}-work-greyed`);
    await tid("alpha-history-forward").click().catch(() => {});
    return;
  }
  await work.click();
  await check("Work is selected", (await work.getAttribute("aria-checked")) === "true", clip(await text(tid("wear-for")), 100));
  await page.locator("#alpha-feeling").fill("polished for a client meeting");
  lastAnswer = null;
  const r = await paid(() => tid("alpha-show-three").click());
  const n = await spreadCount();
  await check("three looks under Work, and the request says so", r.ok && n === 3 && /work/i.test(await text(tid("alpha-request"))), `${r.why}; ${n} cards; request: ${clip(await text(tid("alpha-request")), 80)}`);

  // Every piece's wear type, from the closet the server serves this account.
  const items = await page.request.get(`${BASE}/api/items`).then((x) => x.json()).catch(() => null);
  const byId = new Map((items?.data?.items ?? []).map((i) => [i.id, i]));
  const shown = (lastAnswer?.looks ?? []).flatMap((l) => l.pieces ?? []);
  if (!shown.length || !byId.size) {
    await check("every piece shown is Work only or Anytime", n === 3, `could not read ${shown.length ? "the closet" : "the answer"}; only the render is checked`);
    return;
  }
  const bad = shown.filter((p) => (byId.get(p.itemId)?.wearType ?? "anytime") === "non_work");
  const tally = shown.reduce((acc, p) => ((acc[byId.get(p.itemId)?.wearType ?? "anytime"] = (acc[byId.get(p.itemId)?.wearType ?? "anytime"] ?? 0) + 1), acc), {});
  await check(
    "every piece shown is Work only or Anytime",
    bad.length === 0,
    bad.length ? `Not-for-work pieces shown: ${bad.map((p) => p.name).join(", ")}` : `${shown.length} pieces: ${JSON.stringify(tally)}`,
  );
});

await step("Save a look; log two wears with a note and a thumb; the note becomes a chip", async () => {
  if (!stylistDown && (await spreadCount()) > 0) {
    await explore(0);
    const name = await exploringName();
    await tid("alpha-save").click();
    await tid("alpha-saved").waitFor({ timeout: 20000 }).catch(() => {});
    const href = await tid("alpha-saved").locator('a[href^="/outfits/"]').getAttribute("href").catch(() => null);
    savedOutfit = href?.split("/").pop() ?? null;
    await check("Save this look lands on Saved, with a link to the outfit", Boolean(savedOutfit), `"${name}" → ${href}`);
  } else {
    await check("Save this look", false, stylistDown ?? "no looks on screen to save");
  }
  if (!savedOutfit) {
    // The wear log does not need the model: make an outfit by hand (free) so
    // its half of this step still runs, and say that is what happened.
    const items = await page.request.get(`${BASE}/api/items`).then((x) => x.json()).catch(() => null);
    const list = items?.data?.items ?? [];
    const pick = ["top", "bottom"].map((c) => list.find((i) => i.category === c)).filter(Boolean);
    const made = pick.length
      ? await page.request
          .post(`${BASE}/api/outfits`, { data: { name: `alpha-live ${stamp}`, pieces: pick.map((i) => ({ itemId: i.id, slot: i.category })) } })
          .then((x) => x.json())
          .catch(() => null)
      : null;
    savedOutfit = made?.ok ? made.data.id : null;
    record(savedOutfit ? "PASS" : "FAIL", "fallback: an outfit made by hand for the wear log", savedOutfit ? `outfit ${savedOutfit}` : "could not create one");
    if (!savedOutfit) return;
  }

  await page.goto(`${BASE}/outfits/${savedOutfit}`, { waitUntil: "domcontentloaded" });
  const field = page.locator("#wear-note");
  await field.waitFor({ timeout: 20000 });
  await sleep(800); // hydration: a tap before the handler attaches does nothing
  const note = `hem too long ${stamp}`; // under the 40-char chip limit
  const wore = page.getByRole("button", { name: /wore it/i }).first();

  // Wear 1: a thumb and a note.
  await page.getByRole("button", { name: /^it worked$/i }).click();
  await field.click();
  await typeInLayer(note);
  await check("the note and the thumb are in the form", (await text(field)).includes(note) && /save this/i.test(await text(wore)), `field: ${clip(await text(field), 60)}; button: ${clip(await text(wore), 40)}`);
  await wore.click();
  const row = page.locator("[data-wear]", { hasText: note });
  await row.first().waitFor({ timeout: 15000 }).catch(() => {});
  await check("wear 1 is in the log, with its note and verdict", (await row.count()) >= 1 && /worked/i.test(await text(row)), clip(await text(row), 120));

  // Wear 2: the note is now a quick-pick chip (one short note is the threshold).
  await page.reload({ waitUntil: "domcontentloaded" });
  await field.waitFor({ timeout: 20000 });
  await sleep(800);
  const chip = page.locator("[data-chip]", { hasText: note });
  await check("the first note comes back as a quick-pick chip", (await chip.count()) === 1, `chips: ${(await page.locator("[data-chip]").allInnerTexts()).map((c) => clip(c, 30)).join(" | ") || "(none)"}`);
  if (!(await chip.count())) return;
  await page.getByRole("button", { name: /^it didn't$/i }).click();
  for (let i = 0; i < 10 && !(await text(field)).includes(note); i++) {
    await chip.click();
    await sleep(250);
  }
  await wore.click();
  await sleep(1000);
  let rows = 0;
  for (let i = 0; i < 30 && rows < 2; i++) {
    rows = await page.locator("[data-wear]", { hasText: note }).count();
    if (rows < 2) await sleep(500);
  }
  await check("tapping the chip and logging again: two wears carry that note", rows === 2, `${rows} rows with the note; ${await page.locator("[data-wear]").count()} rows in the log`);
}, { stylist: false });

await step("Running out of combinations", async () => {
  record("SKIP", "exhausting the combinations", "would spend a paid call per spread until the closet runs dry; covered by testing/alpha.mjs against the stub");
}, { stylist: false });

/* ------------------------------ tidy up ------------------------------ */

if (savedOutfit && !KEEP) {
  const del = await page.request.delete(`${BASE}/api/outfits/${savedOutfit}`).catch(() => null);
  console.log(`\ncleanup: deleted the saved outfit and its wears (${del?.status() ?? "failed"}) — KEEP=1 to keep it`);
} else if (savedOutfit) {
  console.log(`\ncleanup: kept outfit ${savedOutfit} (KEEP=1)`);
}
await browser.close();

const tally = (s) => results.filter((r) => r.status === s).length;
console.log("\n── summary");
console.log(`paid stylist calls (spread/round): ${paidCalls}   other /api/stylist-alpha calls: ${freeCalls}   cap: ${CAP}`);
if (pageErrors.length) console.log(`page errors: ${pageErrors.length} — ${pageErrors.slice(0, 3).join(" | ")}`);
if (aborted) console.log(`ABORTED: ${aborted}`);
console.log(`${tally("PASS")} passed, ${tally("FAIL")} failed, ${tally("SKIP")} skipped · screenshots in ${OUT}`);
for (const r of results.filter((x) => x.status === "FAIL")) console.log(`  FAIL  ${r.name}`);
process.exit(tally("FAIL") || aborted ? 1 : 0);
