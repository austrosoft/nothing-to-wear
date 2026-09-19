/**
 * The capture loop, timed: does a photo reach the closet without waiting?
 *
 * This is the assertion the whole feature exists for. Labelling takes 7-20
 * seconds, and before this the garment did not exist until that finished — so
 * cataloguing a wardrobe meant standing in front of it watching a spinner once
 * per piece. What matters is not that the label eventually arrives, it is that
 * SHE DOES NOT WAIT FOR IT.
 *
 * Runs with no ANTHROPIC_API_KEY on purpose. The label then cannot arrive at
 * all, which is the harshest version of the test: if the garment still lands in
 * the closet immediately, it is genuinely not gated on the model.
 *
 * Run:
 *   CLOTHER_DATA_DIR=/tmp/clother-cap CLOTHER_INVITE_CODE=test-invite npx next dev -p 3100
 *   node testing/capture-loop.mjs
 */
import os from "node:os";
import { chromium } from "playwright";
import { signIn } from "./session.mjs";
import sharp from "sharp";
import { writeFile } from "node:fs/promises";

const BASE = "http://localhost:3100";
const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const fails = [];
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};

async function garment(path, fill) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="700" height="900">
    <rect width="700" height="900" fill="#efece6"/>
    <path d="M230 160 L300 130 Q350 190 400 130 L470 160 L590 240 L540 310 L490 275 L490 730 L210 730 L210 275 L160 310 L110 240 Z" fill="${fill}"/>
  </svg>`;
  await writeFile(path, await sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer());
  return path;
}

const browser = await chromium.launch({ executablePath: EXE });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();

// Accounts exist now: without this every goto below lands on /login.
await signIn(page, BASE, "capture-loop");
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));

/*
 * Count what is already there, and assert on the DELTA.
 *
 * Asserting "the closet holds 3" passes once and then fails on the second run
 * against the same data directory, which makes the result a property of the
 * fixture rather than of the code. What this test is actually about is that
 * three photos produce three garments without a wait.
 */
await page.goto(`${BASE}/closet`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);
const before = await page.locator("a[href^='/closet/']").count();

await page.goto(`${BASE}/add`, { waitUntil: "domcontentloaded" });
await page.waitForResponse((r) => r.url().includes("/api/log"), { timeout: 60000 }).catch(() => {});

/*
 * Three garments, back to back, the way a wardrobe is actually catalogued —
 * with a tap of "Next item" between them, because a photo now JOINS the piece
 * on screen unless that has been tapped. That is the whole of capture-02: "it
 * doesn't split them unless I have specifically clicked next."
 *
 * Which means this test is no longer only about speed. If the tap were
 * ignored, the loop below would produce one garment with three photos and the
 * count at the bottom would catch it.
 */
const started = Date.now();
for (const [i, fill] of ["#2f4562", "#7a5c3a", "#6b2f3a"].entries()) {
  if (i > 0) {
    await page.getByRole("button", { name: "Next item", exact: true }).click();
    await page.waitForTimeout(150);
  }
  const file = await garment(`${os.tmpdir()}/cap-${i}.jpg`, fill);
  await page.setInputFiles("#capture-library", file);
  await page
    .waitForResponse((r) => r.url().includes("/api/capture") && r.request().method() === "POST", { timeout: 60000 })
    .catch(() => {});
}
const elapsed = Date.now() - started;

// Three garments should cost three uploads, not three labelling runs. Even
// against a local server, a blocking design could not do this in 15s.
check("three photos captured without waiting on the model", elapsed < 15000, `${elapsed}ms for three`);

await page.waitForTimeout(800);
await page.goto(`${BASE}/closet`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1500);

const after = await page.locator("a[href^='/closet/']").count();
check(
  // Three, not one-with-three-photos: the count is also the assertion that
  // "Next item" is what starts a garment and a photo alone is not.
  "all three are in the closet already",
  after - before === 3,
  `${before} before, ${after} after`,
);

const body = await page.textContent("body");
// No API key, so every one of them reports that it needs her rather than
// claiming a label is coming.
check(
  "the closet says what happened to them",
  /Needs a name/.test(body),
  (body.match(/Needs a name|Reading/g) ?? []).join(",") || "neither",
);
// With no model there is nothing reading anything, so nothing may claim to be.
check("nothing claims to be reading when nothing is", !/Reading the photo/.test(body), "no false spinners");

check("no uncaught page errors", errors.length === 0, errors[0] ?? "none");

await browser.close();
if (fails.length) {
  console.error(`\n${fails.length} failed: ${fails.join(", ")}`);
  process.exit(1);
}
console.log("\nall good");
