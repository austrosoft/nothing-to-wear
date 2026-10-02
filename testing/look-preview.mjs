/**
 * "Preview how I look" (preview-01) — against LOCAL STUBS of Gemini and of
 * Anthropic. No real model is ever called and no key is needed: the dev
 * server gets GEMINI_API_KEY=stub + GEMINI_BASE_URL, and ANTHROPIC_API_KEY=stub
 * + ANTHROPIC_BASE_URL, both pointing at servers this file runs. Anthropic is
 * stubbed because the stylist needs it, and so does the face box.
 *
 * What it asserts:
 *   - the chip on a saved outfit: tinted, never the solid accent, with its cost
 *   - no kept photo: the route answers 400 and the stub hears nothing; in the
 *     UI the photo sheet opens with the guidance, no `capture` attribute
 *   - choosing a photo goes straight on into the picture: waiting tile with
 *     live seconds, then the tile, the Filled-in line; ONE Gemini call
 *   - the face reference: a head box is measured once (stubbed Haiku, feature
 *     tryon_face), and the request carries the close-up as image 2; for an
 *     account whose box came back "no face", it does not
 *   - kept: after a reload the same picture, NO model call; a second POST
 *     without regenerate is cached; the GET lookup finds it in any id order
 *   - full screen: a layer with a history entry, Back closes it
 *   - Regenerate from the photo still kept: an in-page confirm first (Cancel,
 *     Try again anyway, New photo -> keep it then regenerate); from a photo
 *     since changed: straight through. One call each, the old image gone
 *   - the stylist's look shows the chip; making a preview there and saving
 *     the look shows THE SAME picture on the saved outfit, with no call
 *   - the outfits beta card shows the small "On you" picture (chip rendition)
 *   - another account: 404 for the picture in every rendition, 404 for a
 *     preview of foreign item ids (stub hears nothing), null from the lookup
 *   - the per-account cap still applies, and its sentence is shown beside the
 *     control
 *   - deleting a garment forgets every preview of a set that held it
 *
 * Starts its own stubs and dev server on 3780 — stop any other `next dev`.
 *   node testing/look-preview.mjs
 *   SHOTS=1 node testing/look-preview.mjs   # 430x932 light+dark into coordination/ux/preview-01/
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { createClient } from "@libsql/client";
import sharp from "sharp";
import { chromium } from "playwright";
import { signIn, TEST_INVITE } from "./session.mjs";

const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const DIR = "/tmp/clother-look-preview";
const PORT = 3780;
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = process.env.SHOTS === "1";
const SHOT_DIR = "coordination/ux/preview-01";

const fails = [];
let passed = 0;
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (ok) passed++;
  else fails.push(n);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ *
 * Synthetic images. Never a real person.
 * ------------------------------------------------------------------ */
const svg = (w, h, body) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`);

async function personPhoto() {
  const body = `
    <rect width="300" height="400" fill="#d9d6d0"/><rect y="340" width="300" height="60" fill="#c9c4bb"/>
    <g fill="#8c6e5a"><circle cx="150" cy="62" r="24"/><rect x="138" y="84" width="24" height="12"/>
      <path d="M112 100 l-26 92 l10 4 l28 -86 z"/><path d="M188 100 l26 92 l-10 4 l-28 -86 z"/>
      <path d="M106 206 h40 l-4 140 h-22 z"/><path d="M154 206 h40 l-14 140 h-22 z"/></g>
    <path d="M112 96 h76 l8 110 h-92 z" fill="#5b6a74"/>
    <path d="M106 206 h88 l-14 140 h-22 l-4 -120 l-4 120 h-22 z" fill="#2f3438"/>`;
  return sharp(svg(300, 400, body)).resize(1500, 2000).jpeg({ quality: 85 }).toBuffer();
}

/** Each generated picture differs (the shirt colour), so a regenerate is a NEW upload, not a dedupe. */
let generation = 0;
async function dressedPhoto() {
  const hue = (generation++ * 67) % 360;
  const body = `
    <rect width="300" height="400" fill="#e6e4e0"/>
    <g fill="#8c6e5a"><circle cx="150" cy="62" r="24"/><rect x="138" y="84" width="24" height="12"/>
      <path d="M112 100 l-26 92 l10 4 l28 -86 z"/><path d="M188 100 l26 92 l-10 4 l-28 -86 z"/></g>
    <path d="M110 94 h80 l10 116 h-100 z" fill="hsl(${hue},45%,55%)"/>
    <path d="M106 210 h88 l-12 136 h-24 l-8 -116 l-8 116 h-24 z" fill="#3b4a5c"/>
    <rect x="114" y="346" width="30" height="12" rx="5" fill="#fafafa" stroke="#bbb"/>
    <rect x="156" y="346" width="30" height="12" rx="5" fill="#fafafa" stroke="#bbb"/>`;
  return sharp(svg(300, 400, body)).resize(768, 1024).png().toBuffer();
}

const SHAPES = {
  top: "M120 80 h160 l70 70 -40 40 -30 -30 v260 h-160 v-260 l-30 30 -40 -40 z",
  bottom: "M130 60 h140 l20 380 h-70 l-20 -280 -20 280 h-70 z",
  shoes: "M60 300 h120 l40 60 v40 h-160 z M220 300 h120 l40 60 v40 h-160 z",
};
const garment = (colour, shape) =>
  sharp(svg(400, 500, `<rect width="400" height="500" fill="#f5f3ef"/><path d="${shape}" fill="${colour}"/>`)).png().toBuffer();

/* ------------------------------------------------------------------ *
 * Stub Gemini
 * ------------------------------------------------------------------ */
const gemini = [];
let geminiDelay = 0;
function startGemini() {
  return new Promise((resolve) => {
    const srv = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", async () => {
        let body = null;
        try {
          body = JSON.parse(raw);
        } catch {}
        gemini.push({ url: req.url, body });
        if (geminiDelay) await sleep(geminiDelay);
        const data = (await dressedPhoto()).toString("base64");
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            candidates: [{ finishReason: "STOP", content: { role: "model", parts: [{ inlineData: { mimeType: "image/png", data } }] } }],
            usageMetadata: { promptTokenCount: 2600, candidatesTokenCount: 1290 },
          }),
        );
      });
    });
    srv.listen(0, "127.0.0.1", () => resolve({ srv, port: srv.address().port }));
  });
}
const parts = (i = -1) => gemini.at(i)?.body?.contents?.[0]?.parts ?? [];

/* ------------------------------------------------------------------ *
 * Stub Anthropic: the stylist's spread, and the face box
 * ------------------------------------------------------------------ */
const anthropic = [];
let faceFound = true;
function catalogueOf(text) {
  const items = [];
  for (const line of text.split("\n")) {
    const m = line.match(/^(\S+) \| (.+?) \| (\w+) \| fit /);
    if (m) items.push({ id: m[1], name: m[2], category: m[3] });
  }
  return items;
}
function answer(body) {
  if (/haiku/.test(body.model)) {
    return faceFound ? { found: true, x: 0.38, y: 0.08, w: 0.24, h: 0.2 } : { found: false, x: 0, y: 0, w: 0, h: 0 };
  }
  const user = body.messages[0].content.find?.((c) => c.type === "text")?.text ?? body.messages[0].content[0].text;
  const cat = catalogueOf(user);
  const of = (c) => cat.filter((i) => i.category === c);
  const [tops, bottoms, shoes] = [of("top"), of("bottom"), of("shoes")];
  const pc = (i) => ({ itemId: i.id, slot: i.category, styleNote: i.category === "top" ? "Tucked in at the front" : null });
  const look = (n, level) => ({
    level,
    name: `${tops[n % tops.length].name}, ${bottoms[n % bottoms.length].name}`.replace(/\b\w/g, (c) => c.toUpperCase()),
    vision: "Easy colour against a plain base for a slow Saturday — relaxed, a little bright, the kind of calm that looks deliberate.",
    why: "One colourful top against a quiet bottom keeps it simple, and the sneakers keep it easy.",
    gaveWay: null,
    pieces: [pc(tops[n % tops.length]), pc(bottoms[n % bottoms.length]), ...(shoes.length ? [pc(shoes[0])] : [])],
  });
  return { shortfall: null, looks: [look(0, "familiar"), look(1, "stretch"), look(2, "wild")] };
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

/* ------------------------------------------------------------------ *
 * The dev server
 * ------------------------------------------------------------------ */
let server = null;
async function startServer(env) {
  const stamp = `lp-boot-${Date.now()}`;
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
async function upload(page, png) {
  return page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const form = new FormData();
    form.append("files", new Blob([bytes], { type: "image/png" }), "g.png");
    return (await (await fetch("/api/images", { method: "POST", body: form })).json()).data[0].id;
  }, png.toString("base64"));
}
async function makeItem(page, name, category, colour) {
  const imageId = await upload(page, await garment(colour, SHAPES[category]));
  return page.evaluate(
    async ([name, category, imageId]) => {
      const b = await (
        await fetch("/api/items", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, category, imageIds: [imageId] }) })
      ).json();
      if (!b.ok) throw new Error(JSON.stringify(b));
      return b.data.id;
    },
    [name, category, imageId],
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
async function preview(page, itemIds, regenerate) {
  return page.evaluate(
    async ([itemIds, regenerate]) => {
      const r = await fetch("/api/try-on/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(regenerate === undefined ? { itemIds } : { itemIds, regenerate }),
      });
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    [itemIds, regenerate],
  );
}
async function lookup(page, itemIds) {
  return page.evaluate(async (q) => (await fetch(`/api/try-on/preview?items=${q}`, { cache: "no-store" })).json(), itemIds.join(","));
}
async function keepPhoto(page, buf) {
  return page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const form = new FormData();
    form.append("photo", new Blob([bytes], { type: "image/jpeg" }), "me.jpg");
    return (await fetch("/api/try-on/photo", { method: "POST", body: form })).status;
  }, buf.toString("base64"));
}
const imageStatus = (page, id, v = "thumb") =>
  page.evaluate(async ([id, v]) => (await fetch(`/api/images/${id}?v=${v}`, { cache: "no-store" })).status, [id, v]);
const filesFor = (id) => {
  try {
    return readdirSync(`${DIR}/uploads`).filter((f) => f.startsWith(`${id}.`));
  } catch {
    return [];
  }
};
/** Where On you sits on /outfits/[id]: after the You asked card, else right before the pieces list. */
async function onYouOrder(page) {
  return page.evaluate(() => {
    const sec = document.querySelector('[data-testid="look-preview"]');
    const wrap = sec.parentElement;
    const brief = document.querySelector('[data-testid="outfit-brief"]');
    const piecesLabel = [...document.querySelectorAll("p.label")].find((p) => /^\d+ pieces?$/i.test(p.textContent.trim()));
    const piecesBlock = piecesLabel?.parentElement;
    const label = sec.querySelector(".label");
    return {
      hasBrief: Boolean(brief),
      afterBrief: Boolean(brief) && wrap.previousElementSibling === brief,
      beforePieces: wrap.nextElementSibling === piecesBlock,
      piecesBelow: Boolean(piecesBlock) && piecesBlock.getBoundingClientRect().top >= sec.getBoundingClientRect().bottom,
      sameWidth: Boolean(piecesBlock) && Math.abs(sec.getBoundingClientRect().width - piecesBlock.getBoundingClientRect().width) < 1,
      label: label?.textContent.trim(),
      labelUpper: label ? getComputedStyle(label).textTransform : null,
    };
  });
}
async function shoot(page, name, focusPreview = false) {
  if (!SHOTS) return;
  if (focusPreview) {
    await page.evaluate(() => document.querySelector('[data-testid="look-preview"]')?.scrollIntoView({ block: "end" }));
    await page.evaluate(() => window.scrollBy(0, 90)); // clear the tab bar
  }
  mkdirSync(SHOT_DIR, { recursive: true });
  for (const s of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: s });
    await sleep(600);
    await page.screenshot({ path: `${SHOT_DIR}/${name}-${s}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

/* ================================================================== */
rmSync(DIR, { recursive: true, force: true });
const gStub = await startGemini();
const aStub = await startAnthropic();
const PERSON = await personPhoto();
/** A different photo of the same person: new bytes, so a new kept photo, not a dedupe. */
const PERSON2 = await sharp(PERSON).modulate({ brightness: 1.08 }).jpeg({ quality: 85 }).toBuffer();
const browser = await chromium.launch({ executablePath: EXE });
const newCtx = () => browser.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: SHOTS ? 2 : 1 });

let db;
try {
  await startServer({
    GEMINI_API_KEY: "stub",
    GEMINI_BASE_URL: `http://127.0.0.1:${gStub.port}`,
    ANTHROPIC_API_KEY: "stub-key",
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${aStub.port}`,
    CLOTHER_TRYON_DAILY: "20",
    CLOTHER_TRYON_ACCOUNT_DAILY: "3",
  });
  const q = async (sql, args = []) => (await db.execute({ sql, args })).rows;

  const ca = await newCtx();
  const a = await ca.newPage();
  const aCreds = await signIn(a, BASE, "lp-a");
  db = createClient({ url: `file:${DIR}/clother.db` });
  await db.execute("PRAGMA busy_timeout = 5000");
  const aId = (await q("select id from accounts where email = ?", [aCreds.email]))[0].id;

  const tee = await makeItem(a, "Navy knit tee", "top", "#1f3a5f");
  const jeans = await makeItem(a, "Washed straight jeans", "bottom", "#5d7a9a");
  await makeItem(a, "Soft stripe tee", "top", "#c0392b");
  await makeItem(a, "Easy chino", "bottom", "#b59b6a");
  await makeItem(a, "Green cord shirt", "top", "#4a6b3a");
  await makeItem(a, "White sneakers", "shoes", "#f4f4f2");
  const set = [tee, jeans];
  const lookId = await makeLook(a, "Navy knit, washed denim", [
    { itemId: tee, slot: "top" },
    { itemId: jeans, slot: "bottom" },
  ]);

  /* ---- (a) the chip on a saved outfit, no preview yet ---- */
  await a.goto(`${BASE}/outfits/${lookId}`, { waitUntil: "networkidle" });
  const go = a.getByTestId("look-preview-go");
  const goText = (await a.getByTestId("look-preview-go-label").innerText().catch(() => "")).trim();
  check("saved outfit: the action says what it does, and no price (owner: \"you don't need to tell them the price\")", goText === "Preview how I look", goText);
  check("…with one muted line under it", /See these clothes on you/.test(await go.innerText()));
  const chipStyle = await go.evaluate((el) => {
    const pill = el.querySelector('[data-testid="look-preview-go-label"]');
    const box = el.getBoundingClientRect();
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
    return { bg: getComputedStyle(pill).backgroundColor, color: getComputedStyle(pill).color, h: box.height, top: box.top, accent };
  });
  check("…tinted, never the solid accent fill", !/^rgb\(31, 95, 79\)$/.test(chipStyle.bg) && chipStyle.bg !== "rgba(0, 0, 0, 0)", chipStyle.bg);
  check("…a 44px tap target", chipStyle.h >= 44, `${chipStyle.h}`);
  const placement = await onYouOrder(a);
  check("…explain it, then show it: with no You asked card, On you sits right before the pieces list, the same width", !placement.hasBrief && placement.beforePieces && placement.sameWidth, JSON.stringify(placement));
  check("…labelled On you in the label style", placement.label === "On you" && placement.labelUpper === "uppercase");
  const cardBox = await go.boundingBox();
  check("…the empty card is about 3:4 and capped at 360px", cardBox.height <= 360 && cardBox.height > 200, `${Math.round(cardBox.width)}x${Math.round(cardBox.height)}`);
  await shoot(a, "a-outfit-chip", true);

  /* ---- no kept photo: 400 from the route, the sheet in the UI ---- */
  let heard = gemini.length;
  const none = await preview(a, set);
  check("no kept photo: 400 \"Add a photo of yourself first.\"", none.status === 400 && none.body?.error === "Add a photo of yourself first.", `${none.status} ${none.body?.error}`);
  check("…and Gemini heard nothing", gemini.length === heard);
  await go.click();
  await a.getByTestId("look-preview-sheet").waitFor({ timeout: 5000 });
  check("tapping the chip with no photo opens the photo sheet with the guidance", /head to toe, facing the camera, arms slightly away/.test(await a.getByTestId("look-preview-guidance").innerText()));
  const input = a.getByTestId("look-preview-photo");
  check("…its input takes images and has NO capture attribute (library and camera)", (await input.getAttribute("accept")) === "image/*" && (await input.getAttribute("capture")) === null);
  check("…and nothing was spent opening it", gemini.length === heard);
  await shoot(a, "b-photo-sheet");

  /* ---- (c) choose a photo: straight on into the picture ---- */
  geminiDelay = SHOTS ? 4000 : 2000;
  const anthropicBefore = anthropic.length;
  await input.setInputFiles({ name: "me.jpg", mimeType: "image/jpeg", buffer: PERSON });
  await a.getByTestId("look-preview-waiting").waitFor({ timeout: 15000 });
  const waitText = await a.getByTestId("look-preview-waiting").innerText();
  check("the wait names the look", /Dressing you in Navy knit, washed denim…/.test(waitText), waitText.replace(/\n/g, " | "));
  check("…with a live seconds counter", await a.getByTestId("look-preview-seconds").isVisible());
  check("…and the sheet has closed", (await a.getByTestId("look-preview-sheet").count()) === 0);
  await sleep(1200);
  check("…which counts", /^[1-9]\d*s/.test(await a.getByTestId("look-preview-seconds").innerText()));
  await shoot(a, "c-waiting", true);
  await a.getByTestId("look-preview-tile").waitFor({ timeout: 30000 });
  geminiDelay = 0;
  check("one Gemini call", gemini.length === heard + 1, `${gemini.length - heard}`);
  const kept = (await q("select tryon_photo_id id, tryon_face_box box from accounts where id = ?", [aId]))[0];
  const faceBox = JSON.parse(kept.box ?? "null");
  check(
    "the face box was measured once, by the cheap model, and stored naming the photo",
    anthropic.slice(anthropicBefore).filter((b) => /haiku/.test(b.model)).length === 1 && faceBox?.photoId === kept.id && faceBox?.box?.w > 0,
    JSON.stringify(faceBox),
  );
  const faceRows = await q("select model from model_calls where feature = 'tryon_face' and account_id = ?", [aId]);
  check("…metered as feature tryon_face", faceRows.length === 1 && /haiku/.test(faceRows[0].model), JSON.stringify(faceRows));
  const p1 = parts();
  check(
    "the request: text, person, FACE close-up, then the two garments",
    p1.length === 5 && /Image 2 is a close-up of the SAME person's face and hair/.test(p1[0]?.text ?? "") && /Images 3 to 4 are photos of garments/.test(p1[0]?.text ?? ""),
    `${p1.length} parts`,
  );
  const personMeta = await sharp(Buffer.from(p1[1]?.inlineData?.data ?? "", "base64")).metadata();
  const faceMeta = await sharp(Buffer.from(p1[2]?.inlineData?.data ?? "", "base64")).metadata();
  check("the person goes at up to 2048 (this one is 2000 tall)", Math.max(personMeta.width, personMeta.height) === 2000, `${personMeta.width}x${personMeta.height}`);
  check("the face close-up is 768 wide and taller than wide (head and hair)", faceMeta.width === 768 && faceMeta.height > 500, `${faceMeta.width}x${faceMeta.height}`);
  check(
    "the prompt puts identity first and drops held bags",
    /Identity is the most important thing/.test(p1[0]?.text ?? "") && /Remove any bag or accessory they are holding/.test(p1[0]?.text ?? "") && !/\b(she|her|he|his)\b/i.test(p1[0]?.text ?? ""),
  );
  const filled = await a.getByTestId("look-preview-filled").innerText();
  check("no shoes in the look: Filled in: white sneakers", filled === "Filled in: white sneakers", filled);
  const rows1 = await q("select image_id, signature, person_image_id from look_previews where account_id = ?", [aId]);
  check("one look_previews row, keyed by the sorted set", rows1.length === 1 && rows1[0].signature === [...set].sort().join("+") && rows1[0].person_image_id === kept.id, JSON.stringify(rows1));
  const img1 = rows1[0]?.image_id;
  const tileSrc = await a.getByTestId("look-preview-tile").locator("img").getAttribute("src");
  check("the picture is the full rendition, never a cutout or card", tileSrc === `/api/images/${img1}?v=full`, tileSrc);
  await a.getByTestId("look-preview-tile").locator("img").evaluate((i) => (i.complete ? null : new Promise((r) => (i.onload = r))));
  const tileBox = await a.getByTestId("look-preview-tile").boundingBox();
  check("…it fills the On you card, the width of the clothes, capped at 60% of the screen", Math.round(tileBox.width) === 398 && tileBox.height <= 932 * 0.6 + 2, `${tileBox.width}x${tileBox.height}`);
  check("…with a quiet Regenerate under it", (await a.getByTestId("look-preview-regenerate-inline").innerText()).replace(/\s+/g, " ").trim() === "↻ Regenerate");
  check("…and it loaded", await a.getByTestId("look-preview-tile").locator("img").evaluate((i) => (i.complete && i.naturalWidth > 0) || new Promise((r) => { i.onload = () => r(i.naturalWidth > 0); i.onerror = () => r(false); })));
  check("no sideways scroll", await a.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await shoot(a, "d-outfit-preview", true);

  /* ---- kept: reload, cached POST, lookup in any order ---- */
  heard = gemini.length;
  await a.reload({ waitUntil: "networkidle" });
  check("after a reload the picture is still there", (await a.getByTestId("look-preview-tile").locator("img").getAttribute("src")) === `/api/images/${img1}?v=full`);
  const again = await preview(a, set);
  check("a second POST without regenerate is the kept one: cached, same image", again.status === 200 && again.body?.data?.cached === true && again.body.data.imageId === img1);
  const rev = await lookup(a, [jeans, tee]);
  check("the GET lookup finds it with the ids in any order", rev.ok && rev.data.preview?.imageId === img1 && rev.data.hasPhoto === true);
  check("…and says it was made from the photo still kept", rev.data.preview?.fromCurrentPhoto === true);
  check("…and none of that called Gemini", gemini.length === heard);

  /* ---- full screen, as a layer with a history entry ---- */
  const urlBefore = a.url();
  await a.getByTestId("look-preview-tile").click();
  await a.getByTestId("look-preview-layer").waitFor();
  check("the tile opens the picture full screen (the full rendition)", (await a.getByTestId("look-preview-big").getAttribute("src")) === `/api/images/${img1}?v=full`);
  const regenText = (await a.getByTestId("look-preview-regenerate").innerText()).replace(/\s+/g, " ").trim();
  check("…with Regenerate there, no price", regenText === "↻ Regenerate", regenText);
  await a.getByTestId("look-preview-big").evaluate((i) => (i.complete ? null : new Promise((r) => (i.onload = r))));
  await shoot(a, "d2-full-screen");
  await a.goBack();
  await a.getByTestId("look-preview-layer").waitFor({ state: "detached", timeout: 5000 });
  check("the back gesture closes the layer and stays on the look", a.url() === urlBefore);

  /* ---- Regenerate from the SAME photo: the confirm first ---- */
  heard = gemini.length;
  await a.getByTestId("look-preview-tile").click();
  await a.getByTestId("look-preview-regenerate").click();
  const confirmBox = a.getByTestId("look-preview-confirm");
  await confirmBox.waitFor({ timeout: 5000 });
  check("same photo: Regenerate asks first, in the page (not window.confirm)", (await a.getByText("Same photo as last time").count()) === 1 && /Your photo hasn.t changed, so the new picture may look much the same\./.test(await confirmBox.innerText()));
  check("…offering New photo, Try again anyway and Cancel",
    (await a.getByTestId("look-preview-confirm-new-photo").innerText()).trim() === "New photo" &&
    (await a.getByTestId("look-preview-confirm-anyway").innerText()).trim() === "Try again anyway" &&
    (await a.getByTestId("look-preview-confirm-cancel").innerText()).trim() === "Cancel");
  check("…New photo is the picker itself: images, no capture attribute", (await a.getByTestId("look-preview-confirm-photo").getAttribute("accept")) === "image/*" && (await a.getByTestId("look-preview-confirm-photo").getAttribute("capture")) === null);
  check("…and the layer closed behind it", (await a.getByTestId("look-preview-layer").count()) === 0);
  check("…nothing spent asking", gemini.length === heard);
  await shoot(a, "i-regenerate-confirm");
  await a.getByTestId("look-preview-confirm-cancel").click();
  await confirmBox.waitFor({ state: "detached", timeout: 5000 });
  check("Cancel: no call, the same picture", gemini.length === heard && (await a.getByTestId("look-preview-tile").locator("img").getAttribute("src")) === `/api/images/${img1}?v=full`);

  /* ---- Try again anyway: one call, a new picture, the old one gone ---- */
  await a.getByTestId("look-preview-regenerate-inline").click();
  await confirmBox.waitFor({ timeout: 5000 });
  check("the inline Regenerate asks the same question", await confirmBox.isVisible());
  await a.getByTestId("look-preview-confirm-anyway").click();
  await a.waitForFunction((old) => {
    const img = document.querySelector('[data-testid="look-preview-tile"] img');
    return img && !img.getAttribute("src").includes(old);
  }, img1, { timeout: 30000 });
  const img2 = (await q("select image_id from look_previews where account_id = ?", [aId]))[0]?.image_id;
  check("Regenerate: exactly one call and a new image", gemini.length === heard + 1 && img2 && img2 !== img1, `${img1} -> ${img2}`);
  check("…the old image row and its files are gone", (await q("select id from images where id = ?", [img1])).length === 0 && filesFor(img1).length === 0, filesFor(img1).join(","));
  check("…and its URL is a 404", (await imageStatus(a, img1)) === 404);
  check("…still one row for the set", (await q("select count(*) n from look_previews where account_id = ?", [aId]))[0].n === 1);
  check("…the face box was not measured again", (await q("select count(*) n from model_calls where feature = 'tryon_face' and account_id = ?", [aId]))[0].n === 1);

  /* ---- the stylist: the chip on the explored look, then the same picture once saved ---- */
  await a.goto(`${BASE}/stylist`, { waitUntil: "networkidle" });
  await a.getByRole("button", { name: "Cute", exact: true }).click();
  await a.getByTestId("alpha-show-three").click();
  await a.getByTestId("alpha-spread-look").first().waitFor({ timeout: 30000 });
  await a.getByTestId("alpha-spread-look").first().click();
  await a.getByTestId("alpha-go").click();
  await a.getByTestId("alpha-piece").first().waitFor({ timeout: 10000 });
  const sGo = a.getByTestId("look-preview-go");
  await sGo.waitFor({ timeout: 10000 });
  const sBox = await sGo.boundingBox();
  const lastPiece = await a.getByTestId("alpha-piece").last().boundingBox();
  const howBox = await a.getByText("How to wear it", { exact: true }).boundingBox();
  const saveBox = await a.getByTestId("alpha-save").boundingBox();
  const backBox = await a.getByTestId("alpha-back-to-three").boundingBox();
  check(
    "stylist look: On you comes after How to wear it, just above Save this look (\"explain it and then show it\")",
    sBox.y > lastPiece.y + lastPiece.height && sBox.y > howBox.y && sBox.y + sBox.height < saveBox.y && backBox.y < lastPiece.y,
    `card ${Math.round(sBox.y)} how ${Math.round(howBox.y)} save ${Math.round(saveBox.y)}`,
  );
  check(
    "…and Save this look is still the only solid button",
    (await a.evaluate(() => [...document.querySelectorAll(".btn-primary, .btn-block")].filter((b) => b.offsetParent).map((b) => b.textContent.trim()))).join("|") === "Save this look",
  );
  check("stylist look: no sideways scroll", await a.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  await shoot(a, "e-stylist-chip", true);
  heard = gemini.length;
  await sGo.click();
  await a.getByTestId("look-preview-tile").waitFor({ timeout: 30000 });
  check("on the stylist a kept photo goes straight to a picture: one call", gemini.length === heard + 1);
  const stylistImg = (await a.getByTestId("look-preview-tile").locator("img").getAttribute("src")).match(/images\/([^?]+)/)[1];
  await shoot(a, "f-stylist-preview", true);
  heard = gemini.length;
  await a.getByTestId("alpha-save").click();
  await a.getByTestId("alpha-saved").waitFor({ timeout: 10000 });
  await a.getByText("View the look").click();
  await a.waitForURL(/\/outfits\/[^/]+$/);
  await a.getByTestId("look-preview-tile").waitFor({ timeout: 10000 });
  check(
    "saving that look shows THE SAME picture on the saved outfit — no new call",
    (await a.getByTestId("look-preview-tile").locator("img").getAttribute("src")) === `/api/images/${stylistImg}?v=full` && gemini.length === heard,
  );
  const savedOrder = await onYouOrder(a);
  check("…and there On you comes straight after You asked / Why this works, before the pieces list", savedOrder.hasBrief && savedOrder.afterBrief && savedOrder.piecesBelow && savedOrder.sameWidth, JSON.stringify(savedOrder));

  /* ---- the outfits beta card ---- */
  await a.evaluate(async () => fetch("/api/outfits-beta", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ on: true }) }));
  await a.goto(`${BASE}/outfits/beta`, { waitUntil: "networkidle" });
  const card = a.locator(`[data-testid=beta-look][data-look-id="${lookId}"]`);
  const cardImg = card.getByTestId("beta-look-preview");
  check("beta: the card shows the small On you picture, the chip rendition", (await cardImg.getAttribute("src").catch(() => null)) === `/api/images/${img2}?v=chip`);
  await cardImg.evaluate((i) => (i.complete ? null : new Promise((r) => (i.onload = r))));
  check("…which exists (cut when the preview was made, never a cutout)", await cardImg.evaluate((i) => i.naturalWidth === 192), `${await cardImg.evaluate((i) => i.naturalWidth)}`);
  check("…a small inset (36x48) inside the collage, not a column of its own", await cardImg.evaluate((i) => {
    const r = i.getBoundingClientRect();
    const tile = i.parentElement.getBoundingClientRect();
    return Math.round(r.width) === 36 && Math.round(r.height) === 48 && r.right <= tile.right && r.bottom <= tile.bottom;
  }));
  const fit = await a.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
    rights: [...document.querySelectorAll('[data-testid="beta-look"]')].map((c) => Math.round(c.getBoundingClientRect().right)),
    iw: window.innerWidth,
  }));
  check("…and every card fits the 430px screen: no sideways scroll, no card past the edge", fit.sw <= fit.cw && fit.rights.every((r) => r <= fit.iw), JSON.stringify(fit));
  await shoot(a, "g-beta-cards");
  await Promise.all([a.waitForURL(new RegExp(`/outfits/${lookId}`)), card.click()]);
  await a.getByTestId("look-preview-tile").waitFor({ timeout: 10000 });
  check("beta: the opened look does not scroll sideways", await a.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  check("beta: opening the look shows the same control, with the picture", (await a.getByTestId("look-preview-tile").locator("img").getAttribute("src")) === `/api/images/${img2}?v=full`);
  await shoot(a, "h-beta-opened", true);

  /* ---- another account ---- */
  const cb = await newCtx();
  const b = await cb.newPage();
  await signIn(b, BASE, "lp-b");
  for (const v of ["thumb", "full", "chip", "original", "card"]) {
    check(`B gets 404 for A's preview picture (?v=${v})`, (await imageStatus(b, img2, v)) === 404);
  }
  await keepPhoto(b, PERSON);
  heard = gemini.length;
  const foreign = await preview(b, set);
  check("B previewing A's item ids: 404, and Gemini heard nothing", foreign.status === 404 && foreign.body?.ok === false && gemini.length === heard, `${foreign.status}`);
  const foreignLookup = await lookup(b, set);
  check("B's lookup of A's set finds nothing", foreignLookup.ok && foreignLookup.data.preview === null);

  /* ---- a box that came back "no face": no close-up ---- */
  const cc = await newCtx();
  const c = await cc.newPage();
  const cCreds = await signIn(c, BASE, "lp-c");
  const cId = (await q("select id from accounts where email = ?", [cCreds.email]))[0].id;
  faceFound = false;
  const cTop = await makeItem(c, "Grey hoodie", "top", "#888888");
  await keepPhoto(c, PERSON);
  await sleep(500);
  const cRes = await preview(c, [cTop]);
  const cParts = parts();
  check("no face found: the picture is still made", cRes.status === 200, `${cRes.status} ${cRes.body?.error ?? ""}`);
  check(
    "…with no close-up: text, person, one garment",
    cParts.length === 3 && !/close-up/.test(cParts[0]?.text ?? "") && /Image 2 is a photo of a garment/.test(cParts[0]?.text ?? ""),
    `${cParts.length} parts`,
  );
  const cBox = JSON.parse((await q("select tryon_face_box b from accounts where id = ?", [cId]))[0].b ?? "null");
  check("…and the answer is stored, so it is not asked again", cBox && cBox.box === null);
  faceFound = true;

  /* ---- Regenerate: New photo from the confirm, and a photo since changed ---- */
  const cd = await newCtx();
  const d = await cd.newPage();
  const dCreds = await signIn(d, BASE, "lp-d");
  const dId = (await q("select id from accounts where email = ?", [dCreds.email]))[0].id;
  const dTop = await makeItem(d, "Ecru shirt", "top", "#eee8d5");
  const dBottom = await makeItem(d, "Black trousers", "bottom", "#111111");
  const dLook = await makeLook(d, "Ecru and black", [{ itemId: dTop, slot: "top" }, { itemId: dBottom, slot: "bottom" }]);
  await keepPhoto(d, PERSON);
  await sleep(500);
  const dFirst = await preview(d, [dTop, dBottom]);
  const dPhoto1 = (await q("select tryon_photo_id id from accounts where id = ?", [dId]))[0].id;
  await d.goto(`${BASE}/outfits/${dLook}`, { waitUntil: "networkidle" });
  heard = gemini.length;
  await d.getByTestId("look-preview-regenerate-inline").click();
  await d.getByTestId("look-preview-confirm").waitFor({ timeout: 5000 });
  await d.getByTestId("look-preview-confirm-photo").setInputFiles({ name: "me2.jpg", mimeType: "image/jpeg", buffer: PERSON2 });
  await d.waitForFunction((old) => {
    const img = document.querySelector('[data-testid="look-preview-tile"] img');
    return img && !img.getAttribute("src").includes(old);
  }, dFirst.body?.data?.imageId, { timeout: 30000 });
  const dRow = (await q("select image_id, person_image_id from look_previews where account_id = ?", [dId]))[0];
  const dPhoto2 = (await q("select tryon_photo_id id from accounts where id = ?", [dId]))[0].id;
  check("New photo: the photo is kept, then ONE call regenerates from it", gemini.length === heard + 1 && dPhoto2 !== dPhoto1 && dRow?.person_image_id === dPhoto2 && dRow.image_id !== dFirst.body?.data?.imageId, JSON.stringify({ calls: gemini.length - heard, dPhoto1, dPhoto2, dRow }));
  check("…and the confirm has closed", (await d.getByTestId("look-preview-confirm").count()) === 0);

  // The photo changes elsewhere (the /try-on page): this picture is now from an earlier one.
  await keepPhoto(d, PERSON);
  await d.reload({ waitUntil: "networkidle" });
  const dState = await lookup(d, [dTop, dBottom]);
  check("photo changed since: the GET says the picture is not from the current photo", dState.ok && dState.data.preview?.fromCurrentPhoto === false, JSON.stringify(dState.data?.preview));
  await d.getByTestId("look-preview-tile").click();
  check("…the full screen still says Made from an earlier photo of you", /Made from an earlier photo of you/.test(await d.getByTestId("look-preview-layer").innerText()));
  await d.goBack();
  await d.getByTestId("look-preview-layer").waitFor({ state: "detached", timeout: 5000 });
  heard = gemini.length;
  const dImg = dRow?.image_id;
  await d.getByTestId("look-preview-regenerate-inline").click();
  await d.waitForFunction((old) => {
    const img = document.querySelector('[data-testid="look-preview-tile"] img');
    return img && !img.getAttribute("src").includes(old);
  }, dImg, { timeout: 30000 });
  check("…so Regenerate goes straight through: no confirm, one call", gemini.length === heard + 1 && (await d.getByTestId("look-preview-confirm").count()) === 0, `${gemini.length - heard}`);
  await cd.close();

  /* ---- the per-account cap, shown beside the control ---- */
  // A has spent 3 tryon calls today: the first, the regenerate, the stylist's.
  await a.goto(`${BASE}/outfits/${lookId}`, { waitUntil: "networkidle" });
  heard = gemini.length;
  await a.getByTestId("look-preview-tile").click();
  await a.getByTestId("look-preview-regenerate").click();
  await a.getByTestId("look-preview-confirm-anyway").click(); // same photo: past the confirm
  const err = a.getByTestId("look-preview-error");
  await err.waitFor({ timeout: 15000 });
  const errText = await err.innerText();
  // Wait on THE SENTENCE being on screen (a smooth scroll), not a fixed time.
  await a
    .waitForFunction(() => {
      const r = document.querySelector('[data-testid="look-preview-error"]')?.getBoundingClientRect();
      const tab = document.querySelector("nav")?.getBoundingClientRect().top ?? window.innerHeight;
      return r && r.top >= 0 && r.bottom <= tab;
    }, null, { timeout: 5000 })
    .catch(() => {});
  check("the per-account cap still applies: the server's sentence beside the control", /You have had today's 3 try-ons/.test(errText) && gemini.length === heard, errText);
  const errBox = await err.boundingBox();
  const tabTop = await a.evaluate(() => document.querySelector("nav")?.getBoundingClientRect().top ?? 932);
  check("…on screen, clear of the tab bar", errBox && errBox.y >= 0 && errBox.y + errBox.height <= tabTop, `${Math.round(errBox?.y)}+${Math.round(errBox?.height)} tab bar ${Math.round(tabTop)}`);
  check("…and the kept picture is untouched", (await q("select image_id from look_previews where account_id = ? and signature = ?", [aId, [...set].sort().join("+")]))[0]?.image_id === img2);

  /* ---- deleting a garment forgets the previews that held it ---- */
  const without = async () => (await q("select count(*) n from look_previews where account_id = ? and instr(signature, ?) = 0", [aId, jeans]))[0].n;
  const withoutBefore = await without();
  const del = await a.evaluate(async (id) => (await fetch(`/api/items/${id}`, { method: "DELETE" })).status, jeans);
  check(
    "deleting a garment drops every preview of a set that held it, and its picture",
    del === 200 && (await q("select count(*) n from look_previews where signature like ?", [`%${jeans}%`]))[0].n === 0 && (await q("select id from images where id = ?", [img2])).length === 0,
    `${del}`,
  );
  check("…but not a preview of a set without it", (await without()) === withoutBefore, `${withoutBefore}`);

  await ca.close();
  await cb.close();
  await cc.close();
} finally {
  await browser.close();
  stopServer();
  gStub.srv.close();
  aStub.srv.close();
}

console.log(`\n${passed} passed, ${fails.length} failed`);
if (fails.length) {
  console.log("FAILED:\n  " + fails.join("\n  "));
  process.exit(1);
}
process.exit(0);
