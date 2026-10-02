/**
 * Virtual try-on (tryon-01) — against a LOCAL STUB of Gemini. No real Gemini
 * or Anthropic call is ever made and no key is needed: the dev server gets
 * GEMINI_API_KEY=stub and GEMINI_BASE_URL pointing at a tiny HTTP server this
 * file runs, and ANTHROPIC_API_KEY is removed from its environment.
 *
 * What it asserts, refusals first:
 *   - signed out: the page redirects to /login, the routes answer 401
 *   - no GEMINI_API_KEY: 503 with "Gemini key not set"
 *   - the lab route is Next's 404 unless CLOTHER_TRYON_LAB=1, with or
 *     without a session or a token
 *   - account B cannot generate with account A's outfit id (404), and the
 *     stub never hears about it
 *   - an image comes back for a full look, with nothing filled in, and the
 *     request has the documented shape (x-goog-api-key, text first, then
 *     inlineData parts, responseModalities IMAGE, person <= 2048px)
 *   - a jacket-only look reports top, bottom and shoes filled
 *   - a safety block is a readable sentence naming the finishReason
 *   - every call is a model_calls row with feature tryon / tryon_lab
 *   - the per-account cap, the lab cap and the GLOBAL cap each answer 429
 *     with their own sentence
 *   - the screen, driven by taps: photo, look, Generate, wait, result, tag
 *   - the photo is KEPT (tryon-02): it survives a reload and is used with no
 *     re-upload; another account gets 404 for it and has none of its own;
 *     Remove clears the pointer and the files; no photo kept -> 400; a kept
 *     photo that is also a garment's photo survives Remove
 *
 * It starts its own stub and its own dev servers on port 3760, so stop any
 * other `next dev` against this .next directory first.
 *
 *   node testing/tryon.mjs              # assertions
 *   SHOTS=1 node testing/tryon.mjs      # and the 430x932 screenshots, light + dark,
 *                                       # into coordination/ux/tryon-02/
 *
 * Running a server by hand against the stub instead: start this file's stub
 * logic (see `startStub`) on a port, then
 *   CLOTHER_DATA_DIR=/tmp/tryon-x CLOTHER_INVITE_CODE=test-invite \
 *   GEMINI_API_KEY=stub GEMINI_BASE_URL=http://127.0.0.1:<port> npx next dev -p 3760
 */
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, readdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { chromium } from "playwright";
import { signIn, TEST_INVITE } from "./session.mjs";

const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const DIR = "/tmp/clother-tryon";
const PORT = 3760;
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = process.env.SHOTS === "1";
const SHOT_DIR = "coordination/ux/tryon-02";
const LAB_TOKEN = `throwaway-${Date.now()}`; // local only, never configured anywhere real

const fails = [];
let passed = 0;
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (ok) passed++;
  else fails.push(n);
};

/* ------------------------------------------------------------------ *
 * Synthetic images. Never a real person: a grey-wall silhouette.
 * ------------------------------------------------------------------ */

const svg = (w, h, body) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`);

/** A head-to-toe figure on a plain wall, arms slightly out. 1500x2000, so the server must downscale it. */
async function personPhoto() {
  const body = `
    <rect width="300" height="400" fill="#d9d6d0"/>
    <rect y="340" width="300" height="60" fill="#c9c4bb"/>
    <g fill="#8c6e5a">
      <circle cx="150" cy="62" r="24"/>
      <rect x="138" y="84" width="24" height="12"/>
      <path d="M112 96 h76 l8 110 h-92 z"/>
      <path d="M112 100 l-26 92 l10 4 l28 -86 z"/>
      <path d="M188 100 l26 92 l-10 4 l-28 -86 z"/>
      <path d="M106 206 h40 l-4 140 h-22 z"/>
      <path d="M154 206 h40 l-14 140 h-22 z"/>
    </g>
    <path d="M112 96 h76 l8 110 h-92 z" fill="#5b6a74"/>
    <path d="M106 206 h88 l-14 140 h-22 l-4 -120 l-4 120 h-22 z" fill="#2f3438"/>`;
  return sharp(svg(300, 400, body)).resize(1500, 2000).jpeg({ quality: 85 }).toBuffer();
}

/** The "generated" picture: the same figure, dressed in the colours asked for. */
async function dressedPhoto() {
  const body = `
    <rect width="300" height="400" fill="#e6e4e0"/>
    <g fill="#8c6e5a"><circle cx="150" cy="62" r="24"/><rect x="138" y="84" width="24" height="12"/>
      <path d="M112 100 l-26 92 l10 4 l28 -86 z"/><path d="M188 100 l26 92 l-10 4 l-28 -86 z"/></g>
    <path d="M110 94 h80 l10 116 h-100 z" fill="#f4f4f2" stroke="#bbb"/>
    <path d="M104 96 h30 v120 h-36 z M166 96 h30 l6 120 h-36 z" fill="#1f3a5f"/>
    <path d="M106 210 h88 l-12 136 h-24 l-8 -116 l-8 116 h-24 z" fill="#8a8d90"/>
    <rect x="114" y="346" width="30" height="12" rx="5" fill="#fafafa" stroke="#bbb"/>
    <rect x="156" y="346" width="30" height="12" rx="5" fill="#fafafa" stroke="#bbb"/>`;
  return sharp(svg(300, 400, body)).resize(768, 1024).png().toBuffer();
}

const garment = (colour, shape) =>
  sharp(svg(400, 500, `<rect width="400" height="500" fill="#f5f3ef"/><path d="${shape}" fill="${colour}"/>`))
    .png()
    .toBuffer();
const SHAPES = {
  top: "M120 80 h160 l70 70 -40 40 -30 -30 v260 h-160 v-260 l-30 30 -40 -40 z",
  bottom: "M130 60 h140 l20 380 h-70 l-20 -280 -20 280 h-70 z",
  shoes: "M60 300 h120 l40 60 v40 h-160 z M220 300 h120 l40 60 v40 h-160 z",
  outerwear: "M110 70 h180 l80 90 -40 40 -30 -30 v280 h-200 v-280 l-30 30 -40 -40 z",
};

/* ------------------------------------------------------------------ *
 * The stub: a fake Gemini that records every request it receives.
 * ------------------------------------------------------------------ */

const heard = [];
let delayMs = 0;
let canned = null;

function startStub() {
  return new Promise((resolve) => {
    const srv = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", async () => {
        let body = null;
        try {
          body = JSON.parse(raw);
        } catch {
          /* recorded as null */
        }
        heard.push({ url: req.url, key: req.headers["x-goog-api-key"], body });
        const prompt = body?.contents?.[0]?.parts?.[0]?.text ?? "";
        if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
        res.setHeader("content-type", "application/json");
        if (/BLOCKME/.test(prompt)) {
          res.end(
            JSON.stringify({
              candidates: [{ finishReason: "IMAGE_SAFETY", content: { parts: [] } }],
              usageMetadata: { promptTokenCount: 1800, candidatesTokenCount: 0 },
            }),
          );
          return;
        }
        res.end(
          JSON.stringify({
            candidates: [
              {
                finishReason: "STOP",
                content: { role: "model", parts: [{ inlineData: { mimeType: "image/png", data: canned } }] },
              },
            ],
            usageMetadata: { promptTokenCount: 2600, candidatesTokenCount: 1290 },
          }),
        );
      });
    });
    srv.listen(0, "127.0.0.1", () => resolve({ srv, port: srv.address().port }));
  });
}

/* ------------------------------------------------------------------ *
 * The dev server — same discipline as testing/admin.mjs: detached, the
 * whole group killed, and the boot proven by a unique CLOTHER_VERSION.
 * ------------------------------------------------------------------ */

let server = null;
let boot = 0;
async function startServer(extraEnv) {
  await stopServer();
  const stamp = `tryon-boot-${++boot}-${Date.now()}`;
  const env = {
    ...process.env,
    CLOTHER_DATA_DIR: DIR,
    CLOTHER_INVITE_CODE: TEST_INVITE,
    CLOTHER_VERSION: stamp,
    ...extraEnv,
  };
  // No real model can be reached from this test, by construction.
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  for (const [k, v] of Object.entries(extraEnv)) if (v === undefined) delete env[k];
  server = spawn("npx", ["next", "dev", "-p", String(PORT)], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  const log = [];
  server.stdout.on("data", (d) => log.push(String(d)));
  server.stderr.on("data", (d) => log.push(String(d)));
  for (let i = 0; i < 120; i++) {
    try {
      const body = await (await fetch(`${BASE}/api/version`)).json();
      if (body?.data?.version === stamp) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  const why = log.join("");
  if (/Another next dev server is already running/.test(why)) {
    throw new Error(`Another \`next dev\` is running against this .next directory — stop it first.`);
  }
  throw new Error(`server never came up as ${stamp}:\n${why.slice(-1500)}`);
}
async function stopServer() {
  if (!server) return;
  try {
    process.kill(-server.pid, "SIGKILL");
  } catch {
    server.kill("SIGKILL");
  }
  server = null;
  await new Promise((r) => setTimeout(r, 2000));
}

/** Reads the database directly. */
function query(sql) {
  const file = "scripts/_tryon-probe.mts";
  writeFileSync(
    file,
    `import { sqlClient } from "@/lib/db";\n` +
      `const r = await sqlClient.execute(${JSON.stringify(sql)});\n` +
      `console.log("RESULT " + JSON.stringify(r.rows));\nprocess.exit(0);\n`,
  );
  try {
    const out = execFileSync("npx", ["tsx", file], {
      encoding: "utf8",
      env: { ...process.env, CLOTHER_DATA_DIR: DIR, CLOTHER_ACCOUNT: "main" },
    });
    return JSON.parse(out.match(/^RESULT (.*)$/m)[1]);
  } finally {
    unlinkSync(file);
  }
}

/* ------------------------------------------------------------------ *
 * In-page helpers: everything goes through the signed-in browser.
 * ------------------------------------------------------------------ */

async function upload(page, png) {
  return page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const form = new FormData();
    form.append("files", new Blob([bytes], { type: "image/png" }), "g.png");
    const r = await fetch("/api/images", { method: "POST", body: form });
    return (await r.json()).data[0].id;
  }, png.toString("base64"));
}

async function makeItem(page, name, category, colour) {
  const imageId = await upload(page, await garment(colour, SHAPES[category] ?? SHAPES.top));
  return page.evaluate(
    async ([name, category, imageId]) => {
      const r = await fetch("/api/items", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, category, imageIds: [imageId] }),
      });
      const b = await r.json();
      if (!b.ok) throw new Error(JSON.stringify(b));
      return b.data.id;
    },
    [name, category, imageId],
  );
}

async function makeLook(page, name, pieces) {
  return page.evaluate(
    async ([name, pieces]) => {
      const r = await fetch("/api/outfits", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, pieces }),
      });
      const b = await r.json();
      if (!b.ok) throw new Error(JSON.stringify(b));
      return b.data.id;
    },
    [name, pieces],
  );
}

/** `photo` omitted: the server must dress the kept one, or say there is none. */
async function tryOn(page, outfitId, photo) {
  return page.evaluate(
    async ([outfitId, b64]) => {
      const form = new FormData();
      if (b64) {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        form.append("photo", new Blob([bytes], { type: "image/jpeg" }), "me.jpg");
      }
      form.append("outfitId", outfitId);
      const r = await fetch("/api/try-on", { method: "POST", body: form });
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    [outfitId, photo ? photo.toString("base64") : null],
  );
}

async function removePhoto(page) {
  return page.evaluate(async () => {
    const r = await fetch("/api/try-on/photo", { method: "DELETE" });
    return { status: r.status, body: await r.json().catch(() => null) };
  });
}

async function imageStatus(page, id, v = "thumb") {
  return page.evaluate(async ([id, v]) => (await fetch(`/api/images/${id}?v=${v}`, { cache: "no-store" })).status, [id, v]);
}

const keptId = (name) => query(`SELECT tryon_photo_id AS id FROM accounts WHERE name = '${name}'`)[0]?.id ?? null;
const filesFor = (id) => {
  try {
    return readdirSync(`${DIR}/uploads`).filter((f) => f.startsWith(`${id}.`));
  } catch {
    return [];
  }
};
const personPart = () => heard.at(-1)?.body?.contents?.[0]?.parts?.[1]?.inlineData?.data ?? "";

async function lab(page, payload, headers = {}) {
  return page.evaluate(
    async ([payload, headers]) => {
      const r = await fetch("/api/try-on/lab", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(payload),
      });
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    [payload, headers],
  );
}

async function labRaw(payload, headers = {}) {
  const r = await fetch(`${BASE}/api/try-on/lab`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(payload),
    redirect: "manual",
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}

/* ================================================================== */

rmSync(DIR, { recursive: true, force: true });
const stub = await startStub();
canned = (await dressedPhoto()).toString("base64");
const PERSON = await personPhoto();
const STUB_URL = `http://127.0.0.1:${stub.port}`;
const browser = await chromium.launch({ executablePath: EXE });
const newCtx = (scheme = "light") =>
  browser.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: SHOTS ? 2 : 1, colorScheme: scheme });

try {
  /* ---------------- boot 1: no key, lab off ---------------- */
  await startServer({ GEMINI_API_KEY: undefined, GEMINI_BASE_URL: STUB_URL, CLOTHER_TRYON_LAB: undefined });

  const out = await fetch(`${BASE}/try-on`, { redirect: "manual" });
  check(
    "signed out, the page sends you to /login",
    out.status === 307 && /\/login/.test(out.headers.get("location") ?? ""),
    `${out.status} ${out.headers.get("location")}`,
  );
  const outApi = await fetch(`${BASE}/api/try-on`, { method: "POST", redirect: "manual" });
  check("signed out, the route answers 401", outApi.status === 401, `${outApi.status}`);

  const off1 = await labRaw({ model: "gemini-3.1-flash-lite-image" }, { "x-lab-token": "anything" });
  check("lab OFF: with a token header, Next's 404", off1.status === 404, `${off1.status}`);

  const c0 = await newCtx();
  const p0 = await c0.newPage();
  await signIn(p0, BASE, "tryon-nokey");
  const off2 = await lab(p0, { model: "gemini-3.1-flash-lite-image" });
  check("lab OFF: with a session, Next's 404", off2.status === 404, `${off2.status}`);

  const shirt0 = await makeItem(p0, "Plain shirt", "top", "#3a6ea5");
  const look0 = await makeLook(p0, "No key look", [{ itemId: shirt0, slot: "top" }]);
  const nokey = await tryOn(p0, look0, PERSON);
  check(
    "no GEMINI_API_KEY: 503 that says so",
    nokey.status === 503 && /Gemini key not set/.test(nokey.body?.error ?? ""),
    `${nokey.status} ${nokey.body?.error}`,
  );
  await p0.goto(`${BASE}/try-on`, { waitUntil: "networkidle" });
  check(
    "and the page says so before anybody taps",
    await p0.getByTestId("tryon-unconfigured").isVisible().catch(() => false),
  );
  check("the stub heard nothing while there was no key", heard.length === 0, `${heard.length}`);
  await c0.close();

  /* ---------------- boot 2: stub key, lab on, small caps ---------------- */
  /*
   * Arithmetic of the caps, all counted from model_calls since UTC midnight:
   *   D (screen)          1 tryon                 global 1
   *   A full/jacket/block 3 tryon                 global 4  -> A's 4th: account cap 3
   *   lab session + token 2 tryon_lab             global 6  -> 3rd lab: lab cap 2
   *   B, B                2 tryon                 global 8  -> B's 3rd: GLOBAL cap 8
   */
  await startServer({
    GEMINI_API_KEY: "stub",
    GEMINI_BASE_URL: STUB_URL,
    CLOTHER_TRYON_LAB: "1",
    CLOTHER_TRYON_LAB_TOKEN: LAB_TOKEN,
    CLOTHER_TRYON_DAILY: "8",
    CLOTHER_TRYON_ACCOUNT_DAILY: "3",
    CLOTHER_TRYON_LAB_DAILY: "2",
  });

  /* ---- the screen, driven by taps (account D) ---- */
  for (const scheme of ["light"]) {
    const cd = await newCtx(scheme);
    const d = await cd.newPage();
    await signIn(d, BASE, "tryon-screen");
    const blazer = await makeItem(d, "Navy blazer", "outerwear", "#1f3a5f");
    const lookD = await makeLook(d, "Navy blazer, nothing else", [{ itemId: blazer, slot: "outerwear" }]);
    const tee = await makeItem(d, "Striped tee", "top", "#c0392b");
    const jeans = await makeItem(d, "Straight jeans", "bottom", "#2c4a6b");
    await makeLook(d, "Striped tee, straight jeans", [
      { itemId: tee, slot: "top" },
      { itemId: jeans, slot: "bottom" },
    ]);

    const shoot = async (name) => {
      if (!SHOTS) return;
      mkdirSync(SHOT_DIR, { recursive: true });
      for (const s of ["light", "dark"]) {
        await d.emulateMedia({ colorScheme: s });
        await d.waitForTimeout(500);
        await d.screenshot({ path: `${SHOT_DIR}/${name}-${s}.png` });
      }
      await d.emulateMedia({ colorScheme: "light" });
    };

    // The quiet entry point on /account.
    await d.goto(`${BASE}/account`, { waitUntil: "networkidle" });
    const row = d.getByTestId("account-tryon");
    await row.scrollIntoViewIfNeeded();
    check("/account carries a quiet Try on (test) row", (await row.innerText()).includes("Try on (test)"));
    if (SHOTS) await shoot("e-account-row");
    check("it is not in the tab bar", !(await d.locator("nav").innerText().catch(() => "")).includes("Try on"));
    await row.click();
    await d.waitForURL(/\/try-on$/);
    await d.getByTestId("tryon-guidance").waitFor();

    const guidance = await d.getByTestId("tryon-guidance").innerText();
    check(
      "the guidance is on screen before anything is chosen",
      /head to toe, facing the camera, arms slightly away/.test(guidance),
    );
    check(
      "no Generate until there is a photo and a look — it says what to do instead",
      (await d.getByTestId("tryon-generate").count()) === 0 &&
        /Add your photo/.test(await d.getByTestId("tryon-next-step").innerText()),
    );
    check(
      "the look thumbnails are chip renditions, never cutouts",
      await d.evaluate(() =>
        [...document.querySelectorAll("img")].every((i) => !i.src.includes("v=cutout")) &&
        [...document.querySelectorAll("img")].some((i) => i.src.includes("v=chip")),
      ),
    );
    await shoot("a-empty");

    await d.getByTestId("tryon-photo").setInputFiles({ name: "me.jpg", mimeType: "image/jpeg", buffer: PERSON });
    await d.getByTestId("tryon-preview").waitFor();
    const dKept = keptId("ZZ tryon-screen");
    check("choosing a photo keeps it on the account at once", !!dKept, `${dKept}`);

    // The whole point: come back and it is still there, nothing to re-upload.
    await d.reload({ waitUntil: "networkidle" });
    const preview = d.getByTestId("tryon-preview");
    check("after a reload the kept photo is shown under Your photo", await preview.isVisible().catch(() => false));
    const previewSrc = (await preview.getAttribute("src")) ?? "";
    check(
      "served by /api/images as the thumb rendition, never a cutout or a card",
      previewSrc === `/api/images/${dKept}?v=thumb`,
      previewSrc,
    );
    check(
      "and it actually loaded",
      await d.evaluate(() => {
        const i = document.querySelector('[data-testid="tryon-preview"]');
        return !!i && i.complete && i.naturalWidth > 0;
      }),
    );
    const photoLabel = await d.locator("label:has([data-testid=tryon-photo])").innerText();
    check("the control says Change photo, with a Remove beside it", photoLabel.trim() === "Change photo" && (await d.getByTestId("tryon-remove-photo").isVisible()), photoLabel);
    check(
      "the photo input has no capture attribute, so the library is offered too",
      (await d.getByTestId("tryon-photo").getAttribute("capture")) === null &&
        (await d.getByTestId("tryon-photo").getAttribute("accept")) === "image/*",
    );
    check(
      "the subtitle says the photo is kept",
      /your photo is kept for next time/.test(await d.locator("header").first().innerText()),
    );
    await d.getByTestId(`tryon-look-${lookD}`).click();
    const cta = d.getByTestId("tryon-generate");
    const ctaText = await cta.innerText();
    check("Generate carries its cost, from PRICES", /^Generate · ~\d+¢$/.test(ctaText.trim()), ctaText);
    const ctaBox = await cta.boundingBox();
    check("and is at least 44px tall", (ctaBox?.height ?? 0) >= 44, `${ctaBox?.height}`);
    await shoot("b-ready");

    delayMs = SHOTS ? 4000 : 1500;
    await cta.click();
    await d.getByTestId("tryon-waiting").waitFor();
    const waitText = await d.getByTestId("tryon-waiting").innerText();
    check("the wait names the look", /Dressing you in\s+Navy blazer, nothing else…/i.test(waitText), waitText.slice(0, 80));
    check("with a seconds counter", await d.getByTestId("thinking-seconds").isVisible());
    await shoot("c-waiting");
    await d.getByTestId("tryon-result").waitFor({ timeout: 30000 });
    delayMs = 0;
    const filledTag = await d.getByTestId("tryon-filled").innerText();
    check(
      "a jacket-only look shows what was filled in",
      filledTag === "Filled in: white tee, grey trousers, white sneakers",
      filledTag,
    );
    check("the result shows seconds and cost", /^\d+\.\ds · ~\d+¢$/.test(await d.getByTestId("tryon-meta").innerText()));
    check(
      "the page does not scroll sideways",
      await d.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    );
    const dReq = heard.at(-1)?.body?.contents?.[0]?.parts ?? [];
    check(
      "Generate after the reload sent the kept photo (no re-upload) — person part present",
      dReq.length >= 2 && !!dReq[1]?.inlineData?.data,
      `${dReq.length} parts`,
    );
    await d.evaluate(() => window.scrollTo(0, 0));
    await shoot("d-result");

    // Remove, from the screen.
    await d.getByTestId("tryon-remove-photo").click();
    await d.getByTestId("tryon-preview").waitFor({ state: "detached" });
    await d.reload({ waitUntil: "networkidle" });
    check(
      "Remove: after a reload there is no photo, and the control says Add photo",
      (await d.getByTestId("tryon-preview").count()) === 0 &&
        (await d.locator("label:has([data-testid=tryon-photo])").innerText()).trim() === "Add photo",
    );
    check("Remove clears the pointer", keptId("ZZ tryon-screen") === null);
    check(
      "and, used by nothing else, the image row and its files are gone",
      query(`SELECT id FROM images WHERE id = '${dKept}'`).length === 0 && filesFor(dKept).length === 0,
      filesFor(dKept).join(","),
    );
    check("its URL is now a 404", (await imageStatus(d, dKept)) === 404);
    await cd.close();
  }

  /* ---- account A: three looks; account B: one ---- */
  const ca = await newCtx();
  const a = await ca.newPage();
  await signIn(a, BASE, "tryon-a");
  const cb = await newCtx();
  const b = await cb.newPage();
  await signIn(b, BASE, "tryon-b");

  const aTop = await makeItem(a, "White oxford shirt", "top", "#f0f0f0");
  const aBottom = await makeItem(a, "Olive chinos", "bottom", "#6b6b3a");
  const aShoes = await makeItem(a, "Brown loafers", "shoes", "#6b3f1f");
  const aJacket = await makeItem(a, "Denim jacket", "outerwear", "#4a6a8a");
  const aBlock = await makeItem(a, "BLOCKME tee", "top", "#222222");
  const fullLook = await makeLook(a, "Full look", [
    { itemId: aTop, slot: "top" },
    { itemId: aBottom, slot: "bottom" },
    { itemId: aShoes, slot: "shoes" },
  ]);
  const jacketLook = await makeLook(a, "Jacket only", [{ itemId: aJacket, slot: "outerwear" }]);
  const blockLook = await makeLook(a, "Blocked look", [
    { itemId: aBlock, slot: "top" },
    { itemId: aBottom, slot: "bottom" },
    { itemId: aShoes, slot: "shoes" },
  ]);
  const bTop = await makeItem(b, "B grey hoodie", "top", "#888888");
  const bLook = await makeLook(b, "B look", [{ itemId: bTop, slot: "top" }]);

  // Each account's page lists only its own looks.
  await b.goto(`${BASE}/try-on`, { waitUntil: "networkidle" });
  const bPage = await b.locator("body").innerText();
  check("B's page lists B's look and none of A's", bPage.includes("B look") && !bPage.includes("Full look"));

  // B has no kept photo, and cannot get at A's.
  check("B's page shows no photo of its own", (await b.getByTestId("tryon-preview").count()) === 0);
  const bNone = await tryOn(b, bLook);
  check("B with nothing kept: 400", bNone.status === 400 && /Add a photo/.test(bNone.body?.error ?? ""), `${bNone.status}`);

  // B cannot use A's look — and the stub never hears about it.
  const before = heard.length;
  const stolen = await tryOn(b, fullLook, PERSON);
  check("B with A's outfit id: 404", stolen.status === 404 && stolen.body?.ok === false, `${stolen.status}`);
  check("and nothing was sent to the model", heard.length === before);

  // Nothing kept yet: a 400 that says what to do, and nothing reaches the model.
  const heardBeforeNone = heard.length;
  const none = await tryOn(a, fullLook);
  check(
    "no photo sent and none kept: 400 \"Add a photo of yourself first.\"",
    none.status === 400 && none.body?.error === "Add a photo of yourself first.",
    `${none.status} ${none.body?.error}`,
  );
  check("and the stub heard nothing", heard.length === heardBeforeNone);

  // A: a full look.
  const full = await tryOn(a, fullLook, PERSON);
  check(
    "a full look comes back as an image",
    full.status === 200 && /^data:image\/png;base64,/.test(full.body?.data?.image ?? ""),
    `${full.status} ${full.body?.error ?? ""}`,
  );
  check("with nothing filled in", Array.isArray(full.body?.data?.filled) && full.body.data.filled.length === 0);
  check(
    "priced from PRICES, not $0 and not ?",
    typeof full.body?.data?.dollars === "number" && full.body.data.dollars > 0.03 && full.body.data.dollars < 0.05,
    `${full.body?.data?.dollars}`,
  );
  const req = heard.at(-1);
  const parts = req?.body?.contents?.[0]?.parts ?? [];
  check("the request carries x-goog-api-key", req?.key === "stub");
  check(
    "to v1beta/models/<model>:generateContent, default gemini-3.1-flash-lite-image",
    req?.url === "/v1beta/models/gemini-3.1-flash-lite-image:generateContent",
    req?.url,
  );
  check(
    "text first, then person + three garments as inlineData JPEG",
    typeof parts[0]?.text === "string" &&
      parts.length === 5 &&
      parts.slice(1).every((p) => p.inlineData?.mimeType === "image/jpeg" && p.inlineData.data),
    `${parts.length} parts`,
  );
  check(
    "asks for an IMAGE back, 3:4",
    JSON.stringify(req?.body?.generationConfig?.responseModalities) === '["IMAGE"]' &&
      req?.body?.generationConfig?.imageConfig?.aspectRatio === "3:4",
  );
  const personMeta = await sharp(Buffer.from(parts[1]?.inlineData?.data ?? "", "base64")).metadata();
  check(
    "the person photo goes at up to 2048 on the long edge (preview-01; this one is 2000)",
    Math.max(personMeta.width, personMeta.height) === 2000,
    `${personMeta.width}x${personMeta.height}`,
  );
  check("the prompt says fully clothed", /fully clothed/i.test(parts[0]?.text ?? ""));
  check(
    "no Anthropic key, so no face box: no close-up in the request or the prompt (preview-01)",
    !/close-up/.test(parts[0]?.text ?? "") && /Images 2 to 4 are photos of garments/.test(parts[0]?.text ?? ""),
  );

  const aKept = keptId("ZZ tryon-a");
  check("a photo sent with Generate becomes the kept one", !!aKept, `${aKept}`);
  const fullPerson = personPart();

  // A: jacket only — NO photo in the request. The kept one is dressed.
  const jacket = await tryOn(a, jacketLook);
  check("with no photo in the request, the kept one is used (200)", jacket.status === 200, `${jacket.status} ${jacket.body?.error ?? ""}`);
  check("and it is the same picture that was sent before", personPart() === fullPerson && fullPerson.length > 0);
  check(
    "a jacket-only look reports top, bottom and shoes filled",
    JSON.stringify(jacket.body?.data?.filled) === JSON.stringify(["white tee", "grey trousers", "white sneakers"]),
    JSON.stringify(jacket.body?.data?.filled),
  );
  const jPrompt = heard.at(-1)?.body?.contents?.[0]?.parts?.[0]?.text ?? "";
  check(
    "and the prompt names the fillers",
    /white crew-neck t-shirt/.test(jPrompt) && /mid-grey straight-leg trousers/.test(jPrompt) && /white low-top sneakers/.test(jPrompt),
  );

  check("A can fetch A's kept photo", (await imageStatus(a, aKept)) === 200);
  for (const v of ["thumb", "full", "original", "card"]) {
    check(`B gets 404 for A's kept photo (?v=${v})`, (await imageStatus(b, aKept, v)) === 404);
  }
  // B sent the same bytes with its stolen-look attempt, which kept them as B's
  // photo. Same picture, two closets: two rows, never one shared one.
  const bKept = keptId("ZZ tryon-b");
  check("the same photo in two closets is two image rows, never shared", !!bKept && bKept !== aKept, `${bKept} vs ${aKept}`);
  const bDel = await removePhoto(b);
  check(
    "B's Remove removes B's photo only — A's is still kept and still served",
    bDel.status === 200 && keptId("ZZ tryon-b") === null && keptId("ZZ tryon-a") === aKept && (await imageStatus(a, aKept)) === 200,
    `${bDel.status} ${JSON.stringify(bDel.body)} a=${keptId("ZZ tryon-a")}`,
  );
  const bDel2 = await removePhoto(b);
  check("Remove with nothing kept is harmless: removed=false", bDel2.status === 200 && bDel2.body?.data?.removed === false);
  check("B's page still shows no photo after all that", await (async () => {
    await b.reload({ waitUntil: "networkidle" });
    return (await b.getByTestId("tryon-preview").count()) === 0;
  })());

  // A: safety block.
  const blocked = await tryOn(a, blockLook, PERSON);
  check(
    "a safety block is a readable sentence with the finish reason",
    blocked.status === 422 && /no picture/.test(blocked.body?.error ?? "") && /IMAGE_SAFETY/.test(blocked.body?.error ?? ""),
    `${blocked.status} ${blocked.body?.error}`,
  );

  const aId = query(`SELECT id FROM accounts WHERE name = 'ZZ tryon-a'`)[0]?.id;
  const rows = query(
    `SELECT feature, model, ok, input_tokens, output_tokens FROM model_calls WHERE account_id = '${aId}' ORDER BY id`,
  );
  check(
    "each try is a model_calls row, feature tryon",
    rows.length === 3 && rows.every((r) => r.feature === "tryon" && r.model === "gemini-3.1-flash-lite-image"),
    JSON.stringify(rows),
  );
  check(
    "with Gemini's token counts (and the blocked one still costs its input)",
    rows[0].input_tokens === 2600 && rows[0].output_tokens === 1290 && rows[2].input_tokens === 1800,
  );

  // A's fourth: the per-account cap.
  const aCap = await tryOn(a, fullLook, PERSON);
  check(
    "the per-account daily cap answers 429 with a sentence",
    aCap.status === 429 && /You have had today's 3 try-ons/.test(aCap.body?.error ?? ""),
    `${aCap.status} ${aCap.body?.error}`,
  );

  /* ---- Remove, when the kept photo is ALSO a garment's photo ---- */
  // Same bytes in the same closet are one row (saveImage dedupes per account).
  const sharedImg = await upload(a, PERSON);
  check("the same photo uploaded as a garment is the same image row", sharedImg === aKept, `${sharedImg} vs ${aKept}`);
  await a.evaluate(
    async ([imageId]) =>
      fetch("/api/items", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Photo of me as a garment", category: "other", imageIds: [imageId] }),
      }),
    [sharedImg],
  );
  const aDel = await removePhoto(a);
  check("A's Remove answers removed=true and clears the pointer", aDel.body?.data?.removed === true && keptId("ZZ tryon-a") === null);
  check(
    "but the image survives, because a garment still uses it",
    query(`SELECT id FROM images WHERE id = '${aKept}'`).length === 1 && (await imageStatus(a, aKept)) === 200,
  );
  const aAfter = await tryOn(a, fullLook);
  check("generate with no photo kept any more: 400", aAfter.status === 400, `${aAfter.status}`);

  /* ---- the lab ---- */
  const tiny = (await garment("#c0392b", SHAPES.top)).toString("base64");
  const bad = await lab(a, { model: "gemini-2.5-flash-image", garments: [] });
  check("lab: a retired model is refused by Zod (422)", bad.status === 422, `${bad.status}`);
  const labA = await lab(a, {
    model: "gemini-3.1-flash-lite-image",
    person: PERSON.toString("base64"),
    garments: [tiny],
    aspectRatio: "3:4",
  });
  check(
    "lab ON, signed in: an image, ms, requestMs, usage, cost, finishReason, the prompt",
    labA.status === 200 &&
      /^data:image\//.test(labA.body?.data?.image ?? "") &&
      typeof labA.body.data.ms === "number" &&
      typeof labA.body.data.requestMs === "number" &&
      labA.body.data.requestMs <= labA.body.data.ms &&
      labA.body.data.usage?.out === 1290 &&
      labA.body.data.costUsd > 0 &&
      labA.body.data.finishReason === "STOP" &&
      /Virtual try-on/.test(labA.body.data.prompt ?? ""),
    `${labA.status} ${labA.body?.error ?? ""}`,
  );
  const wrongTok = await labRaw({ model: "gemini-3.1-flash-lite-image" }, { "x-lab-token": "nope" });
  check("lab: a wrong token is a 404", wrongTok.status === 404, `${wrongTok.status}`);
  const noAuth = await labRaw({ model: "gemini-3.1-flash-lite-image" });
  check("lab: no session and no token is a 401", noAuth.status === 401, `${noAuth.status}`);
  const labTok = await labRaw(
    { model: "gemini-3-pro-image", prompt: "A plain white t-shirt on a hanger.", garments: [] },
    { "x-lab-token": LAB_TOKEN },
  );
  check(
    "lab: the right token works with no session (text-to-image, prompt override)",
    labTok.status === 200 && /^data:image\//.test(labTok.body?.data?.image ?? ""),
    `${labTok.status} ${labTok.body?.error ?? ""}`,
  );
  check("and the override prompt is what was sent", heard.at(-1)?.body?.contents?.[0]?.parts?.[0]?.text === "A plain white t-shirt on a hanger.");
  const labRows = query(`SELECT account_id, model FROM model_calls WHERE feature = 'tryon_lab' ORDER BY id`);
  check(
    "lab calls are rows with feature tryon_lab; a token call is metered as lab:token",
    labRows.length === 2 && labRows[0].account_id === aId && labRows[1].account_id === "lab:token" && labRows[1].model === "gemini-3-pro-image",
    JSON.stringify(labRows),
  );
  const labCap = await lab(a, { model: "gemini-3.1-flash-lite-image", prompt: "x", garments: [] });
  check("lab: its own daily cap answers 429", labCap.status === 429 && /lab/.test(labCap.body?.error ?? ""), `${labCap.status} ${labCap.body?.error}`);

  /* ---- B, then the GLOBAL cap ---- */
  const b1 = await tryOn(b, bLook, PERSON);
  const b2 = await tryOn(b, bLook, PERSON);
  check("B's own look works, twice", b1.status === 200 && b2.status === 200, `${b1.status} ${b2.status}`);
  const bCap = await tryOn(b, bLook, PERSON);
  check(
    "the GLOBAL cap (lab calls included) answers 429 with its own sentence",
    bCap.status === 429 && /across everyone/.test(bCap.body?.error ?? ""),
    `${bCap.status} ${bCap.body?.error}`,
  );

  await ca.close();
  await cb.close();
} finally {
  await browser.close();
  await stopServer();
  stub.srv.close();
}

console.log(`\n${passed} passed, ${fails.length} failed`);
if (fails.length) {
  console.log("FAILED:\n  " + fails.join("\n  "));
  process.exit(1);
}
process.exit(0);
