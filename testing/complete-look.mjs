/**
 * "Complete this look" (complete-01) — Mix & match and a garment page open
 * THE stylist with pieces kept, against a LOCAL STUB of Anthropic. No real
 * model is called and no key is spent.
 *
 * What it asserts:
 *   - builder: the tinted ✦ Complete this look is HIDDEN on an empty board,
 *     a link to /stylist?keep=<board ids> with pieces and a slot free, and
 *     DISABLED with its one-line reason when every slot is filled; Search your
 *     closet stays the only solid action
 *   - closet: ✦ Style this piece links to /stylist?keep=<id> for an owned,
 *     slotted garment; absent for underwear (no slot) and for a wishlist piece
 *   - /stylist?keep: a foreign id (another account's) and an unknown id are
 *     dropped silently; the kept pieces show under "Building around" with chip
 *     renditions (never ?v=cutout); × drops one; with none left an empty
 *     request is not a request again
 *   - an empty request is valid in keep mode: the API body carries the keeps
 *     as memory and "Complete this look"; the stub hears both KEEP lines and
 *     not the foreign id; three looks come back, each with every kept piece
 *   - a new brief clears the keeps, as it always has
 *   - every slot kept: the stylist answers (one look at most, two calls at
 *     most) and does not hang
 *
 * Starts its own stub and dev server on 3790 — stop any other `next dev`.
 *   node testing/complete-look.mjs
 *   SHOTS=1 node testing/complete-look.mjs   # 430x932 light+dark into coordination/ux/complete-01/
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, rmSync } from "node:fs";
import sharp from "sharp";
import { chromium } from "playwright";
import { signIn, TEST_INVITE } from "./session.mjs";

const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const DIR = "/tmp/clother-complete-look";
const PORT = 3790;
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = process.env.SHOTS === "1";
const SHOT_DIR = "coordination/ux/complete-01";

const fails = [];
let passed = 0;
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (ok) passed++;
  else fails.push(n);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ *
 * Photo-like garments: a fabric texture (feTurbulence), soft shading, a
 * floor and a shadow. Never a real photo, never a person.
 * ------------------------------------------------------------------ */
const SHAPES = {
  top: "M150 90 h100 q0 30 50 30 l90 60 -40 70 -50 -30 v300 h-200 v-300 l-50 30 -40 -70 90 -60 q50 0 50 -30 z",
  bottom: "M140 70 h120 l30 470 h-95 l-35 -330 -35 330 h-95 z",
  skirt: "M140 90 h120 l70 360 h-260 z",
  outerwear: "M145 70 h110 l95 55 35 285 -50 12 -35 -215 v330 h-200 v-330 l-35 215 -50 -12 35 -285 z M198 110 h4 v420 h-4 z",
  shoes: "M50 380 q0 -60 40 -60 l60 20 q30 30 70 40 v60 h-170 z M230 380 q0 -60 40 -60 l60 20 q30 30 70 40 v60 h-170 z",
  bag: "M120 230 h160 l20 240 h-200 z M160 230 q0 -90 40 -90 q40 0 40 90 h-14 q0 -74 -26 -74 q-26 0 -26 74 z",
  accessory: "M110 160 h180 v60 h-50 v280 h-60 v-280 h-70 z",
  jewelry: "M150 210 a50 50 0 1 0 1 0 z M150 228 a32 32 0 1 1 -1 0 z M250 210 a50 50 0 1 0 1 0 z M250 228 a32 32 0 1 1 -1 0 z",
  underwear: "M110 200 h180 l-20 120 q-70 40 -140 0 z",
};
async function garmentPhoto(colour, shape) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="560" viewBox="0 0 400 560">
    <defs>
      <filter id="fab"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="3"/>
        <feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="table" tableValues="0 0.22"/></feComponentTransfer>
        <feComposite in2="SourceGraphic" operator="in"/></filter>
      <linearGradient id="shade" x1="0" x2="1"><stop offset="0" stop-color="#000" stop-opacity="0.18"/>
        <stop offset="0.45" stop-color="#fff" stop-opacity="0.08"/><stop offset="1" stop-color="#000" stop-opacity="0.22"/></linearGradient>
      <radialGradient id="floor" cx="0.5" cy="0.4" r="0.8"><stop offset="0" stop-color="#f1eee9"/><stop offset="1" stop-color="#d8d3cb"/></radialGradient>
    </defs>
    <rect width="400" height="560" fill="url(#floor)"/>
    <ellipse cx="200" cy="535" rx="150" ry="14" fill="#000" opacity="0.12"/>
    <path d="${shape}" fill="${colour}" fill-rule="evenodd"/>
    <path d="${shape}" fill="url(#shade)" fill-rule="evenodd"/>
    <path d="${shape}" fill="#fff" filter="url(#fab)" fill-rule="evenodd"/>
  </svg>`;
  return sharp(Buffer.from(svg)).resize(1200, 1680).jpeg({ quality: 86 }).toBuffer();
}

/* ------------------------------------------------------------------ *
 * Stub Anthropic: builds three looks AROUND whatever was kept
 * ------------------------------------------------------------------ */
const anthropic = [];
function catalogueOf(text) {
  const items = [];
  for (const line of text.split("\n")) {
    const m = line.match(/^(\S+) \| (.+?) \| (\w+) \| fit /);
    if (m) items.push({ id: m[1], name: m[2], category: m[3] });
  }
  return items;
}
const VISIONS = {
  familiar: "Soft texture against a clean line for a cool afternoon — easy, warm, quietly put together.",
  stretch: "A little contrast in weight and tone for a gallery Saturday — relaxed, considered, never trying too hard.",
  wild: "Warm tones played against cool ones for an evening out — confident, a touch unexpected, still entirely you.",
};
const WHY = {
  familiar: "The kept pieces carry the look; the rest stays quiet so they read first.",
  stretch: "A change of texture underneath makes the kept pieces feel newer than they are.",
  wild: "The one bolder piece pulls against the kept ones, and the shoes settle the argument.",
};
const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);
function answer(body) {
  const user = body.messages[0].content[0].text;
  const cat = catalogueOf(user);
  const keepIds = [...user.matchAll(/KEEP .*? \((\S+)\) —/g)].map((m) => m[1]);
  const kept = keepIds.map((id) => cat.find((i) => i.id === id)).filter(Boolean);
  const of = (c) => cat.filter((i) => i.category === c && !keepIds.includes(i.id));
  const has = (c) => kept.some((k) => k.category === c);
  const levels = /Give a spread of three/.test(user) ? ["familiar", "stretch", "wild"] : [null];
  const looks = levels.map((level, n) => {
    const pieces = kept.map((i) => ({ itemId: i.id, slot: i.category, styleNote: i.category === "top" ? "Tucked in at the front" : null }));
    const add = (c, k) => {
      const list = of(c);
      if (!has(c) && list.length) pieces.push({ itemId: list[k % list.length].id, slot: c, styleNote: c === "bottom" ? "Cuffed once at the ankle" : null });
    };
    add("top", n);
    add("bottom", n);
    add("shoes", n);
    if (n === 2) add("outerwear", 0);
    if (n === 1) add("bag", 0);
    // Named for what it is made of: the first kept piece and the last one added.
    const words = (p) => cat.find((i) => i.id === p.itemId).name.split(" ");
    const [first, last] = [words(pieces[0]), words(pieces.at(-1))];
    const name = `${cap(first[0])} ${cap(first.at(-1))}, ${cap(last[0])} ${cap(last.at(-1))}`;
    return { ...(level ? { level } : {}), name, vision: VISIONS[level ?? "familiar"], why: WHY[level ?? "familiar"], gaveWay: null, pieces };
  });
  return { shortfall: null, looks };
}
function startAnthropic() {
  return new Promise((resolve) => {
    const srv = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const body = JSON.parse(raw || "{}");
        anthropic.push(body);
        res.setHeader("content-type", "application/json");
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
    srv.listen(0, "127.0.0.1", () => resolve({ srv, port: srv.address().port }));
  });
}
const userTextOf = (body) => body?.messages?.[0]?.content?.[0]?.text ?? "";

/* ------------------------------------------------------------------ *
 * The dev server
 * ------------------------------------------------------------------ */
let server = null;
async function startServer(env) {
  const stamp = `cl-boot-${Date.now()}`;
  const full = { ...process.env, CLOTHER_DATA_DIR: DIR, CLOTHER_INVITE_CODE: TEST_INVITE, CLOTHER_VERSION: stamp, ...env };
  delete full.ANTHROPIC_AUTH_TOKEN;
  server = spawn("npx", ["next", "dev", "-p", String(PORT)], { env: full, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const log = [];
  server.stdout.on("data", (d) => log.push(String(d)));
  server.stderr.on("data", (d) => log.push(String(d)));
  for (let i = 0; i < 120; i++) {
    try {
      if ((await (await fetch(`${BASE}/api/version`)).json())?.data?.version === stamp) return log;
    } catch {}
    await sleep(1000);
  }
  throw new Error(`server never came up:\n${log.join("").slice(-1500)}`);
}
function stopServer() {
  if (!server) return;
  try {
    process.kill(-server.pid, "SIGKILL");
  } catch {
    server.kill("SIGKILL");
  }
}

/* ------------------------------------------------------------------ *
 * Helpers through the signed-in browser
 * ------------------------------------------------------------------ */
async function upload(page, buf) {
  return page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const form = new FormData();
    form.append("files", new Blob([bytes], { type: "image/jpeg" }), "g.jpg");
    return (await (await fetch("/api/images", { method: "POST", body: form })).json()).data[0].id;
  }, buf.toString("base64"));
}
const imageIds = [];
async function makeItem(page, spec) {
  const imageId = await upload(page, await garmentPhoto(spec.hex, SHAPES[spec.shape ?? spec.category]));
  imageIds.push(imageId);
  return page.evaluate(
    async ([spec, imageId]) => {
      const { hex, colour, ...rest } = spec;
      const fields = Object.fromEntries(Object.entries(rest).filter(([k]) => k !== "shape"));
      const b = await (
        await fetch("/api/items", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...fields, colors: [{ name: colour, hex }], imageIds: [imageId] }),
        })
      ).json();
      if (!b.ok) throw new Error(JSON.stringify(b));
      return b.data.id;
    },
    [spec, imageId],
  );
}
async function makeLook(page, name, pieces) {
  return page.evaluate(
    async ([name, pieces]) => {
      const b = await (await fetch("/api/outfits", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, pieces }) })).json();
      if (!b.ok) throw new Error(JSON.stringify(b));
      return b.data.id;
    },
    [name, pieces],
  );
}
async function shoot(page, name) {
  if (!SHOTS) return;
  mkdirSync(SHOT_DIR, { recursive: true });
  for (const s of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: s });
    await sleep(600);
    await page.screenshot({ path: `${SHOT_DIR}/${name}-${s}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
}
/** The solid accent fill, counted on visible buttons and links. */
async function solidActions(page) {
  return page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.color = "var(--accent)";
    document.body.appendChild(probe);
    const accent = getComputedStyle(probe).color;
    probe.remove();
    return [...document.querySelectorAll("button, a")]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(el).backgroundColor === accent;
      })
      .map((el) => el.textContent.trim());
  });
}

const CLOSET = [
  { name: "Cream cable-knit jumper", category: "top", colour: "cream", hex: "#e8dcc4", warmth: 4, formality: 2 },
  { name: "White oxford shirt", category: "top", colour: "white", hex: "#f3f2ee", warmth: 2, formality: 3 },
  { name: "Striped Breton tee", category: "top", colour: "navy", hex: "#2f3d5c", warmth: 2, formality: 1 },
  { name: "Dark indigo straight jeans", category: "bottom", colour: "navy", hex: "#27344d", warmth: 3, formality: 2 },
  { name: "Camel wool trousers", category: "bottom", colour: "camel", hex: "#b48a5a", warmth: 3, formality: 3 },
  { name: "Black pleated midi skirt", category: "bottom", shape: "skirt", colour: "black", hex: "#2a2828", warmth: 2, formality: 3 },
  { name: "White leather sneakers", category: "shoes", colour: "white", hex: "#efefea", warmth: 2, formality: 1 },
  { name: "Brown suede Chelsea boots", category: "shoes", colour: "brown", hex: "#6b4a33", warmth: 3, formality: 2 },
  { name: "Navy wool overcoat", category: "outerwear", colour: "navy", hex: "#232f45", warmth: 5, formality: 4 },
  { name: "Tan leather tote", category: "bag", colour: "tan", hex: "#b07b4f", warmth: 1, formality: 2 },
  { name: "Grey cashmere scarf", category: "accessory", colour: "grey", hex: "#8d8d8f", warmth: 4, formality: 2 },
  { name: "Gold hoop earrings", category: "jewelry", colour: "gold", hex: "#c9a548", warmth: 1, formality: 3 },
];

/* ================================================================== */
rmSync(DIR, { recursive: true, force: true });
const aStub = await startAnthropic();
const browser = await chromium.launch({ executablePath: EXE });
const newCtx = () => browser.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: SHOTS ? 2 : 1 });

try {
  await startServer({ ANTHROPIC_API_KEY: "stub-key", ANTHROPIC_BASE_URL: `http://127.0.0.1:${aStub.port}` });

  /* ---- B: another closet, whose id must never be kept for A ---- */
  const cb = await newCtx();
  const b = await cb.newPage();
  await signIn(b, BASE, "cl-b");
  const foreign = await makeItem(b, { name: "Red silk camisole", category: "top", colour: "red", hex: "#b0303a" });

  /* ---- A: the fixture closet ---- */
  const ca = await newCtx();
  const a = await ca.newPage();
  await signIn(a, BASE, "cl-a");
  const id = {};
  for (const spec of CLOSET) id[spec.name] = await makeItem(a, spec);
  const knickers = await makeItem(a, { name: "Cotton briefs", category: "underwear", colour: "white", hex: "#f2f0ec" });
  const wishlist = await makeItem(a, { name: "Olive bomber jacket", category: "outerwear", shape: "outerwear", colour: "olive", hex: "#5d6040", status: "wishlist" });
  const jumper = id["Cream cable-knit jumper"];
  const jeans = id["Dark indigo straight jeans"];
  // Every rendition the screens use, cut before any screenshot (no placeholders).
  await a.evaluate(async (ids) => {
    for (const i of ids) for (const v of ["chip", "card", "detail"]) await fetch(`/api/images/${i}?v=${v}`);
  }, imageIds.slice(1));

  /* ---- builder: hidden on an empty board ---- */
  await a.goto(`${BASE}/build`, { waitUntil: "networkidle" });
  check("builder: no Complete this look on an empty board (hidden, not greyed)", (await a.getByText("Complete this look").count()) === 0);

  /* ---- builder: two pieces, through the tray and the picker ---- */
  for (const [slot, name] of [["tops", "Cream cable-knit jumper"], ["bottoms", "Dark indigo straight jeans"]]) {
    await a.locator(`button[aria-label="Add ${slot}"]`).click();
    await a.locator("li button", { hasText: name }).first().click();
    await sleep(400);
  }
  const link = a.getByTestId("complete-look");
  await link.waitFor({ state: "visible", timeout: 10000 });
  const href = await link.getAttribute("href");
  check("builder: with two pieces, ✦ Complete this look links to /stylist?keep=<board ids>", href === `/stylist?keep=${jumper},${jeans}`, href);
  check("…and its label carries the ✦", /✦\s*Complete this look/.test(await link.innerText()));
  const solidB = await solidActions(a);
  check("…and it is tinted: Search your closet is still the one solid action", solidB.length === 1 && /Search your closet/.test(solidB[0]), JSON.stringify(solidB));
  const box = await link.boundingBox();
  check("…and it is a 44px target on screen", box && box.height >= 44 && box.y + box.height < 932 - 60, JSON.stringify(box));
  await shoot(a, "a-builder-two-pieces");

  /* ---- builder: every slot filled ---- */
  const fullLook = await makeLook(a, "Everything on", [
    { itemId: jumper, slot: "top" },
    { itemId: jeans, slot: "bottom" },
    { itemId: id["Navy wool overcoat"], slot: "outerwear" },
    { itemId: id["Brown suede Chelsea boots"], slot: "shoes" },
    { itemId: id["Tan leather tote"], slot: "bag" },
    { itemId: id["Grey cashmere scarf"], slot: "accessory" },
    { itemId: id["Gold hoop earrings"], slot: "jewelry" },
  ]);
  await a.goto(`${BASE}/build?outfit=${fullLook}`, { waitUntil: "networkidle" });
  const full = a.getByTestId("complete-look-full");
  await full.waitFor({ state: "visible", timeout: 10000 });
  check("builder: every slot filled — the action is disabled", await full.locator("button").isDisabled());
  check("…with one line saying why", /This look has every piece it needs\. Take one out to get ideas\./.test(await full.innerText()));
  check("…and no link to the stylist", (await a.getByTestId("complete-look").count()) === 0);
  await a.getByText("Hide the board").click().catch(() => {});
  await sleep(300);
  await shoot(a, "b-builder-full");

  /* ---- closet garment page ---- */
  await a.goto(`${BASE}/closet/${jumper}`, { waitUntil: "networkidle" });
  const style = a.getByTestId("style-this-piece");
  check("closet: ✦ Style this piece links to /stylist?keep=<id>", (await style.getAttribute("href")) === `/stylist?keep=${jumper}`);
  const solidC = await solidActions(a);
  check("…and it is not the page's solid action", !solidC.some((t) => /Style this piece/.test(t)), JSON.stringify(solidC));
  const sBox = await style.boundingBox();
  check("…visible without scrolling", sBox && sBox.y + sBox.height <= 932 - 60, JSON.stringify(sBox));
  await shoot(a, "c-closet-style-this-piece");
  await a.goto(`${BASE}/closet/${knickers}`, { waitUntil: "networkidle" });
  check("closet: no Style this piece for a category with no outfit slot", (await a.getByTestId("style-this-piece").count()) === 0);
  await a.goto(`${BASE}/closet/${wishlist}`, { waitUntil: "networkidle" });
  check("closet: no Style this piece for a wishlist garment", (await a.getByTestId("style-this-piece").count()) === 0);

  /* ---- the stylist, opened with keeps — a foreign and an unknown id among them ---- */
  const bodies = [];
  a.on("request", (r) => {
    if (r.url().endsWith("/api/stylist-alpha") && r.method() === "POST") bodies.push(JSON.parse(r.postData() || "{}"));
  });
  const res = await a.goto(`${BASE}/stylist?keep=${jumper},${foreign},nope-not-an-id,${jeans}`, { waitUntil: "networkidle" });
  const html = await res.text();
  const kept = await a.getByTestId("alpha-kept-piece").evaluateAll((els) => els.map((e) => e.getAttribute("data-item")));
  check("stylist: Building around shows the two owned pieces, in order", JSON.stringify(kept) === JSON.stringify([jumper, jeans]), JSON.stringify(kept));
  // The id itself is in her own URL (and so in Next's payload); what must not
  // cross is anything the server knows about it.
  check(
    "…and a foreign id is dropped silently — its garment is nowhere on the page",
    !kept.includes(foreign) && !html.includes("Red silk camisole") && !(await a.content()).includes("Red silk camisole"),
  );
  const srcs = await a.getByTestId("alpha-building-around").locator("img").evaluateAll((els) => els.map((e) => e.getAttribute("src")));
  check("…thumbnails are the chip rendition, never a cutout", srcs.length === 2 && srcs.every((s) => /\?v=chip$/.test(s)), JSON.stringify(srcs));
  const go = a.getByTestId("alpha-show-three");
  check("…an empty request is allowed while pieces are kept", !(await go.isDisabled()) && (await a.locator("#alpha-feeling").inputValue()) === "");
  const solidS = await solidActions(a);
  check("…and Show me three is the one solid action", solidS.length === 1 && /Show me three/.test(solidS[0]), JSON.stringify(solidS));
  await shoot(a, "d-stylist-building-around");

  /* ---- drop one with ×, then the other: words become required again ---- */
  await a.getByTestId("alpha-kept-piece").first().click();
  check("× drops a kept piece", (await a.getByTestId("alpha-kept-piece").count()) === 1);
  await a.getByTestId("alpha-kept-piece").first().click();
  check("…and with none left the section goes and an empty request is not a request", (await a.getByTestId("alpha-building-around").count()) === 0 && (await go.isDisabled()));

  /* ---- Show me three, empty request, two kept ---- */
  await a.goto(`${BASE}/stylist?keep=${jumper},${foreign},${jeans}`, { waitUntil: "networkidle" });
  const before = anthropic.length;
  bodies.length = 0;
  await a.getByTestId("alpha-show-three").click();
  await a.getByTestId("alpha-spread-look").first().waitFor({ state: "visible", timeout: 30000 });
  const body = bodies[0] ?? {};
  const keepMem = (body.memory ?? []).filter((m) => m.kind === "keep").map((m) => m.value);
  check("API: the spread is asked with request \"Complete this look\"", body.request === "Complete this look", body.request);
  check("API: the kept pieces are memory keeps, and only those", JSON.stringify(keepMem) === JSON.stringify([jumper, jeans]), JSON.stringify(keepMem));
  const up = userTextOf(anthropic[before]);
  check(
    "model: both pieces arrive as KEEP lines, the foreign id nowhere",
    up.includes(`(${jumper}) — it must be in every look`) && up.includes(`(${jeans}) — it must be in every look`) && !up.includes(foreign),
  );
  check("model: the request is \"Complete this look\"", /How they want to feel: "Complete this look"/.test(up));
  const looks = await a.getByTestId("alpha-spread-look").evaluateAll((els) => els.map((e) => [...e.querySelectorAll("img")].map((i) => i.alt)));
  check(
    "three looks, each containing every kept piece",
    looks.length === 3 && looks.every((alts) => alts.includes("Cream cable-knit jumper") && alts.includes("Dark indigo straight jeans")),
    JSON.stringify(looks),
  );
  check("the request line reads Complete this look", /Complete this look/.test(await a.getByTestId("alpha-request").innerText()));
  check("So far shows the two keeps", ((await a.getByTestId("alpha-memory").innerText()).match(/Keep:/g) ?? []).length === 2);
  await a.evaluate(() => window.scrollTo(0, 0));
  await shoot(a, "e-stylist-three-ideas");

  /* ---- a new brief clears the keeps ---- */
  await a.getByTestId("alpha-request").click();
  check("rewriting the brief does not show Building around (a new brief clears it)", (await a.getByTestId("alpha-building-around").count()) === 0);
  await a.locator("#alpha-feeling").fill("something for a cold walk");
  const before2 = anthropic.length;
  await a.getByTestId("alpha-show-three").click();
  await a.getByTestId("alpha-spread-look").first().waitFor({ state: "visible", timeout: 30000 });
  const up2 = userTextOf(anthropic[before2]);
  check("a new brief sends no KEEP lines", up2.length > 0 && !/KEEP /.test(up2) && /cold walk/.test(up2));

  /* ---- every slot kept: answers, does not hang ---- */
  const all = [jumper, jeans, id["Navy wool overcoat"], id["Brown suede Chelsea boots"], id["Tan leather tote"], id["Grey cashmere scarf"], id["Gold hoop earrings"]];
  await a.goto(`${BASE}/stylist?keep=${all.join(",")}`, { waitUntil: "networkidle" });
  check("every slot kept: all seven shown under Building around", (await a.getByTestId("alpha-kept-piece").count()) === 7);
  const before3 = anthropic.length;
  const t0 = Date.now();
  await a.getByTestId("alpha-show-three").click();
  await a.waitForFunction(() => !document.querySelector('[data-testid="alpha-waiting"]') && document.querySelector('[data-testid="alpha-request"]'), null, { timeout: 30000 });
  const n = await a.getByTestId("alpha-spread-look").count();
  check("…the stylist answers without hanging: at most one look, at most two model calls", n <= 1 && anthropic.length - before3 <= 2 && Date.now() - t0 < 30000, `looks=${n} calls=${anthropic.length - before3}`);
  check("…and no failure card", (await a.getByTestId("alpha-fallback").count()) === 0);

  /* ---- a plain /stylist is unchanged ---- */
  await a.goto(`${BASE}/stylist`, { waitUntil: "networkidle" });
  check("plain /stylist: no Building around, and an empty request is still not a request", (await a.getByTestId("alpha-building-around").count()) === 0 && (await a.getByTestId("alpha-show-three").isDisabled()));

  await ca.close();
  await cb.close();
} finally {
  await browser.close();
  stopServer();
  aStub.srv.close();
}

console.log(`\n${passed} passed, ${fails.length} failed`);
if (fails.length) {
  console.log("FAILED:\n  " + fails.join("\n  "));
  process.exit(1);
}
process.exit(0);
