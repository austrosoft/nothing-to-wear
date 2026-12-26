/**
 * layer-02 on screen: a cardigan goes over a top and over a dress, and the
 * board shows every piece of the look, in the builder, on the saved look and
 * in the stylist.
 *
 * Stub Anthropic, no money. Starts its own dev server.
 *   node testing/layers-flow.mjs
 *   SHOTS=coordination/ux/layer-02 node testing/layers-flow.mjs   # + 430x932, light and dark
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, rmSync } from "node:fs";
import sharp from "sharp";
import { chromium } from "playwright";
import { signIn, TEST_INVITE } from "./session.mjs";

const PORT = 3177;
const STUB_PORT = 4577;
const BASE = `http://127.0.0.1:${PORT}`;
const DIR = "/tmp/clother-layers-flow";
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const fails = [];
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------ the stub model ------------------------------ */

const asked = [];
const stub = createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = JSON.parse(raw);
    const text = body.messages[0].content[0].text;
    asked.push(text);
    const cat = text
      .split("\n")
      .map((l) => l.match(/^(\S+) \| (.+?) \| (\w+)(?:, layer)? \| fit /))
      .filter(Boolean)
      .map((m) => ({ id: m[1], name: m[2], category: m[3] }));
    const look = (level, name, ...res) => ({
      level, name, vision: "Soft grey over clean lines.", why: "The knit softens the look.", gaveWay: null,
      pieces: res.map((re) => cat.find((i) => re.test(i.name))).filter(Boolean)
        .map((i) => ({ itemId: i.id, slot: i.category, styleNote: /cardigan/i.test(i.name) ? "Worn open" : null })),
    });
    const out = {
      shortfall: null,
      looks: [
        look("familiar", "Grey Knit, White Cotton", /tee/, /cardigan/, /jeans/, /boots/),
        look("stretch", "Knit Over Green", /dress/, /cardigan/, /boots/),
        look("wild", "White and Denim", /tee/, /jeans/, /boots/, /bag/),
      ],
    };
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({
      id: "msg_stub", type: "message", role: "assistant", model: body.model,
      content: [{ type: "text", text: JSON.stringify(out) }],
      stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 },
    }));
  });
});
await new Promise((r) => stub.listen(STUB_PORT, "127.0.0.1", r));

/* ------------------------------ the app ------------------------------ */

rmSync(DIR, { recursive: true, force: true });
const stamp = `layers-${Date.now()}`;
const server = spawn("npx", ["next", "dev", "-p", String(PORT)], {
  env: {
    ...process.env, CLOTHER_DATA_DIR: DIR, CLOTHER_INVITE_CODE: TEST_INVITE, CLOTHER_VERSION: stamp,
    ANTHROPIC_API_KEY: "stub-key", ANTHROPIC_BASE_URL: `http://127.0.0.1:${STUB_PORT}`,
  },
  stdio: "ignore",
  detached: true,
});
async function done() {
  try { process.kill(-server.pid, "SIGKILL"); } catch {}
  stub.close();
  console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(", ")}` : "\nall good");
  process.exit(fails.length ? 1 : 0);
}
process.on("unhandledRejection", (err) => { console.log(err); fails.push("crashed"); void done(); });
for (let i = 0; i < 240; i++) {
  try { if ((await (await fetch(`${BASE}/api/version`)).json())?.data?.version === stamp) break; } catch {}
  await sleep(250);
}

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: SHOTS ? 2 : 1 })).newPage();
await signIn(page, BASE, "layers");

/** Drawn garments, so a shot can be read: made up, nobody's clothes. */
const DRAW = {
  tee: (c) => `<path d="M330 260 L430 220 Q500 270 570 220 L670 260 L760 400 L670 450 L650 420 L650 860 L350 860 L350 420 L330 450 L240 400Z" fill="${c}"/>`,
  cardigan: (c) => `<path d="M340 230 L440 200 L500 420 L560 200 L660 230 L780 760 L690 790 L640 520 L650 980 L520 980 L505 470 L495 470 L480 980 L350 980 L360 520 L310 790 L220 760Z" fill="${c}"/><g fill="#5a5148">${[560, 660, 760, 860].map((y) => `<circle cx="540" cy="${y}" r="11"/>`).join("")}</g>`,
  dress: (c) => `<path d="M400 180 L420 180 L440 300 Q500 340 560 300 L580 180 L600 180 L620 420 L600 560 L720 1130 L280 1130 L400 560 L380 420Z" fill="${c}"/>`,
  jeans: (c) => `<path d="M350 180 L650 180 L690 1120 L550 1120 L500 480 L450 1120 L310 1120Z" fill="${c}"/>`,
  boots: (c) => `<path d="M260 380 L430 380 L430 760 L470 860 L470 920 L230 920 L250 760Z M560 380 L730 380 L740 760 L760 920 L520 920 L520 860 L560 760Z" fill="${c}"/>`,
  bag: (c) => `<path d="M380 560 Q500 260 620 560" fill="none" stroke="${c}" stroke-width="28"/><rect x="280" y="550" width="440" height="340" rx="40" fill="${c}"/>`,
};
const photo = (kind, hex) =>
  sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1300"><rect width="1000" height="1300" fill="#e9e5dc"/>${DRAW[kind](hex)}</svg>`)).jpeg({ quality: 88 }).toBuffer();
const GARMENTS = [
  ["White cotton tee", "top", "t-shirt", "tee", "white", "#fdfdfb"],
  ["Soft grey knit cardigan", "top", "cardigan", "cardigan", "grey", "#9aa0a8"],
  ["Green slip dress", "dress", "slip dress", "dress", "green", "#2f7d4f"],
  ["Blue straight jeans", "bottom", "jeans", "jeans", "blue", "#3b5a8c"],
  ["Brown ankle boots", "shoes", "ankle boots", "boots", "brown", "#6d4a30"],
  ["Tan leather bag", "bag", "shoulder bag", "bag", "tan", "#c29a68"],
];
const ids = {};
for (const [name, category, subcategory, kind, colour, hex] of GARMENTS) {
  const up = await (await page.request.post(`${BASE}/api/images`, { multipart: { files: { name: "p.jpg", mimeType: "image/jpeg", buffer: await photo(kind, hex) } } })).json();
  const made = await (await page.request.post(`${BASE}/api/items`, {
    data: { name, category, subcategory, colors: [{ name: colour, hex }], formality: 2, warmth: 3, seasons: ["fall"], status: "owned", aiGenerated: 0, imageIds: [up.data[0].id], styleDescription: `${name}.` },
  })).json();
  if (!made.ok) throw new Error(`${name}: ${JSON.stringify(made)}`);
  ids[kind] = made.data.id;
  await page.request.get(`${BASE}/api/images/${up.data[0].id}?v=card`);
}

const both = async (name) => {
  if (!SHOTS) return;
  await page.waitForLoadState("networkidle");
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    await sleep(600);
    await page.screenshot({ path: `${SHOTS}/${name}-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
};
/** Names of the pieces actually painted on the flat-lay, with their boxes. */
const board = async () => {
  await page.locator(".\\@container img").first().waitFor({ timeout: 20000 });
  return page.$$eval(".\\@container img", (imgs) =>
    imgs.map((i) => ({ name: i.alt, ...JSON.parse(JSON.stringify(i.getBoundingClientRect())) })),
  );
};
const has = (b, re) => b.find((p) => re.test(p.name) && p.width > 20 && p.height > 20);
const pick = async (slot, name) => {
  await page.getByRole("button", { name: new RegExp(`^(Add )?${slot}(:|$)`, "i") }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name }).click();
  await dialog.waitFor({ state: "hidden", timeout: 10000 });
};
const save = async () => {
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/outfits") && r.request().method() === "POST"),
    page.getByRole("button", { name: "Save look" }).click(),
  ]);
  return (await res.json()).data;
};

/* --- 1. dress + cardigan --- */
await page.goto(`${BASE}/build`, { waitUntil: "networkidle" });
await pick("Dresses", /Green slip dress/);
await page.getByRole("button", { name: /^Add tops/i }).click();
const row = page.getByRole("dialog").getByRole("button", { name: /Soft grey knit cardigan/ });
await row.waitFor();
check("the picker says which piece is a layer", /layer/.test(await row.innerText()));
await both("1-picker");
await row.click();
await pick("Shoes", /Brown ankle boots/);
let b = await board();
check("builder: dress and cardigan are both on the board", Boolean(has(b, /dress/) && has(b, /cardigan/)), b.map((p) => p.name).join(", "));
check("builder: no line says a piece won't show", !/won.t show/.test(await page.locator("body").innerText()));
await both("2-dress-cardigan");
const dressLook = await save();
check("saved: dress, cardigan and boots", dressLook.pieces.length === 3);
await page.goto(`${BASE}/outfits/${dressLook.id}`, { waitUntil: "networkidle" });
b = await board();
check("saved look: the board shows all three", b.length === 3 && Boolean(has(b, /cardigan/)), b.map((p) => p.name).join(", "));
await both("3-saved-look");

/* --- 2. top + cardigan, in either order --- */
await page.goto(`${BASE}/build`, { waitUntil: "networkidle" });
await pick("Tops", /cardigan/);
await pick("Bottoms", /jeans/);
await pick("Tops", /White cotton tee/);
await pick("Shoes", /boots/);
b = await board();
const [tee, cardi] = [has(b, /tee/), has(b, /cardigan/)];
check("builder: picking a tee keeps the cardigan", Boolean(tee && cardi), b.map((p) => p.name).join(", "));
check("builder: the cardigan sits beside the tee, not squeezed under it", Boolean(tee && cardi) && cardi.x < tee.x && tee.height > 90, `tee ${Math.round(tee?.height)}px`);
await both("4-top-cardigan");
const topLook = await save();
check("saved: four pieces", topLook.pieces.length === 4);
await page.goto(`${BASE}/build?outfit=${topLook.id}`, { waitUntil: "networkidle" });
check("opening it again keeps all four", (await board()).length === 4);

/* --- 3. the stylist --- */
await page.goto(`${BASE}/stylist`, { waitUntil: "networkidle" });
await page.locator("textarea").first().fill("something easy");
await page.getByRole("button", { name: /show me three/i }).click();
await page.getByText("Grey Knit, White Cotton").first().waitFor({ timeout: 30000 });
check("stylist: the catalogue marks the layer", asked.some((t) => /Soft grey knit cardigan \| top, layer \|/.test(t)));
check("stylist: a dress + cardigan look is shown", await page.getByText("Knit Over Green").first().isVisible());
await page.getByText("Grey Knit, White Cotton").first().click();
await page.getByTestId("alpha-go").click();
await page.getByTestId("alpha-swap-mode").click();
await page.getByRole("button", { name: /Remove Soft grey knit cardigan/ }).click();
const memory = await page.getByTestId("alpha-memory").innerText();
check("stylist: taking off the cardigan does not ban tops", /Not: Soft grey knit cardigan/.test(memory) && !/No tops/i.test(memory), memory.replace(/\n/g, " "));

await browser.close();
await done();
