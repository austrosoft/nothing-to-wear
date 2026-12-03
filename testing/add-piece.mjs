/**
 * layer-01 — "add a shirt to this, even if you don't agree" — and the bug it
 * came with: "Cream cable-knit sweater vest — over the black ribbed long
 * sleeve" on a look with no long sleeve in it, which the try-on then invented.
 *
 *   1. TOPS LAYER. A look of vest + long sleeve + skirt keeps BOTH tops; it
 *      used to lose the second one silently while its styleNote stayed.
 *   2. A LOOK THAT LOSES A PIECE IS NOT SHOWN. Four tops (one over the limit)
 *      is rejected whole, never shown with words about the dropped one.
 *   3. "+ Add a piece" on the board: any kind, any garment. A second top
 *      LAYERS; a full single slot says "Replaces your …" before the tap and
 *      then replaces. Each add is a keep and one restyle call, whose words
 *      describe exactly the pieces on screen, handed ONLY those pieces.
 *   4. A failed restyle keeps her look and says so in a line.
 *
 * Stub Anthropic, no money. Starts its own dev server — stop any other.
 *   node testing/add-piece.mjs
 *   SHOTS=/some/dir node testing/add-piece.mjs   # + 430x932, light and dark
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { rmSync, mkdirSync } from "node:fs";
import sharp from "sharp";
import { chromium } from "playwright";
import { signIn, TEST_INVITE } from "./session.mjs";

const PORT = 3171;
const STUB_PORT = 4599;
const BASE = `http://127.0.0.1:${PORT}`;
const DIR = "/tmp/clother-add-piece";
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const fails = [];
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------ the stub model ------------------------------ */

let restyleBroken = false;
const restyleCalls = [];
function catalogueOf(text) {
  const items = [];
  for (const line of text.split("\n")) {
    const m = line.match(/^(\S+) \| (.+?) \| (\w+) \| fit /);
    if (m) items.push({ id: m[1], name: m[2], category: m[3] });
  }
  return items;
}
function answer(body) {
  const system = typeof body.system === "string" ? body.system : body.system?.[0]?.text ?? "";
  const user = body.messages[0].content[0].text;
  const cat = catalogueOf(user);
  const find = (re) => cat.find((i) => re.test(i.name));
  if (/put this outfit together themselves/.test(system)) {
    restyleCalls.push(user);
    if (restyleBroken) throw new Error("broken");
    const shirt = cat.find((i) => /poplin/i.test(i.name));
    return {
      name: shirt ? "Cream Cable, White Poplin" : "Cream Cable, Black Rib",
      vision: "Cream cable over a crisp collar for a bright cold morning, a little bookish and very warm.",
      why: shirt
        ? "The poplin collar and cuffs peek out of the chunky knit, so the leather mini reads polished rather than edgy."
        : "The fine black rib under the chunky cream knit gives the leather mini a soft, warm top half.",
      notes: cat.map((i) => ({
        itemId: i.id,
        styleNote: /vest/i.test(i.name)
          ? shirt ? "Buttoned over the poplin shirt, collar out" : "Over the black ribbed long sleeve"
          : /poplin/i.test(i.name)
            ? "Under the vest, cuffs folded once over the knit"
            : /ribbed/i.test(i.name)
              ? "Under the vest, sleeves pushed up a little"
              : null,
      })),
    };
  }
  // The stylist: a spread of three.
  const vest = find(/vest/i), rib = find(/ribbed/i), skirt = find(/mini skirt/i), sneakers = find(/sneakers/i);
  const tee = find(/Breton/i), shirt = find(/poplin/i), jeans = find(/jeans/i), boots = find(/boots/i);
  const pc = (i, note = null) => ({ itemId: i.id, slot: "top", styleNote: note });
  const slotted = (i, note = null) => ({ ...pc(i, note), slot: i.category === "shoes" ? "shoes" : i.category });
  return {
    shortfall: null,
    looks: [
      {
        level: "familiar",
        name: "Cream Cable, Black Leather",
        vision: "Chunky cream over fine black rib, a leather mini and clean sneakers: warm, a little preppy.",
        why: "Chunky cream texture softens the leather mini while the layers keep you warm.",
        gaveWay: null,
        pieces: [slotted(vest, "Over the black ribbed long sleeve"), slotted(rib, "Sleeves pushed up"), slotted(skirt), slotted(sneakers)],
      },
      {
        // One top too many: the fourth is dropped, so the look must not show.
        level: "stretch",
        name: "Stub Four Tops",
        vision: "Too many layers.",
        why: "Stub.",
        gaveWay: null,
        pieces: [slotted(tee), slotted(rib), slotted(vest), slotted(shirt, "Under everything"), slotted(jeans)],
      },
      {
        level: "wild",
        name: "Stripes and Denim",
        vision: "Navy stripes, dark denim and boots for a long walk by the water.",
        why: "Stripes keep the denim from going flat.",
        gaveWay: null,
        pieces: [slotted(tee, "Half tucked"), slotted(jeans), slotted(boots)],
      },
    ],
  };
}
const stub = createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    res.setHeader("content-type", "application/json");
    const body = JSON.parse(raw);
    let out;
    try {
      out = answer(body);
    } catch {
      res.statusCode = 500;
      res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "stub down" } }));
      return;
    }
    setTimeout(() => {
      res.end(
        JSON.stringify({
          id: "msg_stub",
          type: "message",
          role: "assistant",
          model: body.model,
          content: [{ type: "text", text: JSON.stringify(out) }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
      );
    }, 400);
  });
});
await new Promise((r) => stub.listen(STUB_PORT, "127.0.0.1", r));

/* ------------------------------ the app ------------------------------ */

rmSync(DIR, { recursive: true, force: true });
const stamp = `add-${Date.now()}`;
const server = spawn("npx", ["next", "dev", "-p", String(PORT)], {
  env: {
    ...process.env, CLOTHER_DATA_DIR: DIR, CLOTHER_INVITE_CODE: TEST_INVITE, CLOTHER_VERSION: stamp,
    ANTHROPIC_API_KEY: "stub-key", ANTHROPIC_BASE_URL: `http://127.0.0.1:${STUB_PORT}`,
  },
  stdio: "ignore",
  detached: true,
});
for (let i = 0; i < 120; i++) {
  try { if ((await (await fetch(`${BASE}/api/version`)).json())?.data?.version === stamp) break; } catch {}
  await sleep(1000);
}
async function done() {
  try { process.kill(-server.pid, "SIGKILL"); } catch {}
  stub.close();
  console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
  process.exit(fails.length ? 1 : 0);
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: SHOTS ? 2 : 1 });
const page = await context.newPage();
await signIn(page, BASE, "add-piece");

async function photo(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const garment = await sharp({ create: { width: 600, height: 800, channels: 3, background: { r, g, b } } }).png().toBuffer();
  return sharp({ create: { width: 1000, height: 1300, channels: 3, background: { r: 222, g: 218, b: 208 } } })
    .composite([{ input: garment, top: 250, left: 200 }])
    .jpeg({ quality: 85 })
    .toBuffer();
}
const GARMENTS = [
  ["Cream cable-knit sweater vest", "top", "cream", "#efe5d0", 4],
  ["Black ribbed long sleeve", "top", "black", "#1c1c1e", 2],
  ["White cotton poplin shirt", "top", "white", "#f6f5f2", 2],
  ["Striped Breton tee", "top", "navy", "#1f2a4a", 2],
  ["Black leather mini skirt", "bottom", "black", "#2a2a2c", 2],
  ["Dark indigo straight jeans", "bottom", "navy", "#24305a", 3],
  ["White leather sneakers", "shoes", "white", "#e9e7e2", 3],
  ["Brown leather ankle boots", "shoes", "brown", "#6d4a30", 4],
];
const ids = {};
for (const [name, category, colour, hex, warmth] of GARMENTS) {
  const up = await (await page.request.post(`${BASE}/api/images`, { multipart: { files: { name: "p.jpg", mimeType: "image/jpeg", buffer: await photo(hex) } } })).json();
  const made = await (await page.request.post(`${BASE}/api/items`, {
    data: { name, category, colors: [{ name: colour, hex }], formality: 2, warmth, seasons: ["fall", "winter"], status: "owned", aiGenerated: 0, imageIds: [up.data[0].id], styleDescription: `${name}.` },
  })).json();
  if (!made.ok) throw new Error(`${name}: ${JSON.stringify(made)}`);
  ids[name] = made.data.id;
}
// Renditions exist before anything is shot.
for (const id of Object.values(ids)) {
  const item = (await (await page.request.get(`${BASE}/api/items/${id}`)).json()).data;
  const img = item.primaryImageId ?? item.imageIds?.[0];
  if (img) await page.request.get(`${BASE}/api/images/${img}?v=card`);
}

const both = async (name) => {
  if (!SHOTS) return;
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    await sleep(600);
    await page.screenshot({ path: `${SHOTS}/${name}-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
};

await page.goto(`${BASE}/stylist`, { waitUntil: "networkidle" });
await page.getByRole("button", { name: "Cosy", exact: true }).click();
await page.getByTestId("alpha-show-three").click();
await page.getByTestId("alpha-spread-look").first().waitFor({ timeout: 30000 });
const spreadText = await page.locator("body").innerText();
check("1. a look of vest + long sleeve keeps BOTH tops", /Cream Cable, Black Leather/.test(spreadText));
check("2. a look that lost a piece is not shown at all", !/Stub Four Tops/.test(spreadText) && (await page.getByTestId("alpha-spread-look").count()) === 2);

await page.getByTestId("alpha-spread-look").first().locator("button").first().click();
await page.getByRole("button", { name: "Explore this outfit" }).click();
await page.getByTestId("alpha-piece").first().waitFor();
const boardNames = await page.getByTestId("alpha-piece").allInnerTexts();
check("1. …and on the board: four pieces, the long sleeve among them", boardNames.length === 4 && boardNames.some((t) => /ribbed long sleeve/i.test(t)), boardNames.join(" / "));
check("1. …and its How to wear it names only what is there", /over the black ribbed long sleeve/i.test(await page.getByTestId("alpha-how-to-wear").innerText()));
const addBox = await page.getByTestId("alpha-add-any").boundingBox();
check("3. '+ Add a piece' is on the board", Boolean(addBox));
await page.getByTestId("alpha-add-any").scrollIntoViewIfNeeded();
await both("1-board-add-tile");

// A second top: layered (two of three allowed slots taken, so it adds).
await page.getByTestId("alpha-add-any").click();
await page.getByTestId("alpha-add-any-sheet").waitFor();
await page.getByTestId("alpha-add-any-piece").first().waitFor();
const effect = await page.getByTestId("alpha-add-any-effect").innerText().catch(() => "");
check("3. the sheet says a top will be LAYERED, before the tap", /^Layered with your/.test(effect), effect);
const inLook = await page.getByTestId("alpha-add-any-piece").filter({ hasText: "In this look" }).count();
check("3. pieces already in the look are shown, not pickable", inLook === 2);
await both("2-add-sheet-tops");
await page.getByTestId("alpha-add-any-slot").filter({ hasText: "Bottom" }).click();
await page.getByTestId("alpha-add-any-piece").filter({ hasText: /jeans/i }).waitFor();
const replaceLine = await page.getByTestId("alpha-add-any-effect").innerText().catch(() => "");
check("3. a full single slot says what it REPLACES, before the tap", /^Replaces your Black leather mini skirt/.test(replaceLine), replaceLine);
await both("3-add-sheet-bottom");
await page.getByTestId("alpha-add-any-slot").filter({ hasText: "Top" }).click();
await page.getByTestId("alpha-add-any-piece").filter({ hasText: /poplin/i }).click();
const restyling = await page.getByTestId("alpha-restyling").isVisible().catch(() => false);
check("3. while it restyles, the words are replaced by an animated wait", restyling);
if (restyling) await both("4-restyling");
await page.getByTestId("alpha-why").waitFor({ timeout: 15000 });
const why = await page.getByTestId("alpha-why").innerText();
const tips = await page.getByTestId("alpha-how-to-wear").innerText();
const after = await page.getByTestId("alpha-piece").allInnerTexts();
check("3. the poplin shirt is added, nothing else changed", after.length === 5 && after.some((t) => /poplin/i.test(t)) && after.some((t) => /ribbed/i.test(t)) && after.some((t) => /mini skirt/i.test(t)), after.join(" / "));
check("3. Why it works is rewritten for her set", /poplin collar/.test(why), why);
check("3. How to wear it is rewritten too", /Under the vest, cuffs folded/.test(tips) && /Buttoned over the poplin/.test(tips), tips);
const last = restyleCalls.at(-1) ?? "";
check("3. the restyle was handed exactly the five pieces on screen", catalogueOf(last).length === 5 && /White cotton poplin shirt/.test(last));
check("3. the added piece is kept (More like this builds around it)", (await page.getByTestId("alpha-memory").innerText().catch(() => "")).includes("Keep: White cotton poplin"));
await page.getByTestId("alpha-why-block").scrollIntoViewIfNeeded();
await both("5-restyled");

// Three tops now: the fourth REPLACES the last one.
await page.getByTestId("alpha-add-any").click();
await page.getByTestId("alpha-add-any-piece").first().waitFor();
const full = await page.getByTestId("alpha-add-any-effect").innerText();
check("3. at three tops the sheet says the next one replaces", /^Replaces your White cotton poplin shirt/.test(full), full);
restyleBroken = true;
await page.getByTestId("alpha-add-any-piece").filter({ hasText: /Breton/i }).click();
await page.getByText(/couldn't write it up just now/).waitFor({ timeout: 15000 }).catch(() => {});
const afterFail = await page.getByTestId("alpha-piece").allInnerTexts();
check("4. a failed restyle keeps her piece and says so", afterFail.some((t) => /Breton/i.test(t)) && !afterFail.some((t) => /poplin/i.test(t)) && (await page.getByText(/couldn't write it up just now/).isVisible()));
check("4. …and shows no words written for a different set", (await page.getByTestId("alpha-why-block").count()) === 0);

// The saved look keeps three tops: the outfits schema allows layers.
restyleBroken = false;
await page.getByTestId("alpha-save").click();
await page.getByTestId("alpha-saved").waitFor({ timeout: 15000 }).catch(() => {});
check("1. a look with three tops saves", await page.getByTestId("alpha-saved").isVisible());

await browser.close();
await done();
