import os from "node:os";
import { chromium } from "playwright";
import { signIn } from "./session.mjs";
import sharp from "sharp";
import { writeFile } from "node:fs/promises";
const BASE = "http://localhost:3100";
const fails = [];
const check = (n, ok, d = "") => { console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`); if (!ok) fails.push(n); };

async function shot(p, fill) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="700" height="900"><rect width="700" height="900" fill="#efece6"/><circle cx="350" cy="450" r="300" fill="${fill}"/></svg>`;
  await writeFile(p, await sharp(Buffer.from(svg)).jpeg().toBuffer());
  return p;
}

const b = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome" });
const page = await (await b.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 2 })).newPage();

// Accounts exist now: without this every goto below lands on /login.
await signIn(page, BASE, "angle-attach");
const errs = []; page.on("pageerror", (e) => errs.push(String(e).slice(0, 150)));

await page.goto(`${BASE}/closet`, { waitUntil: "domcontentloaded" });
await page.waitForResponse((r) => r.url().includes("/api/log"), { timeout: 60000 }).catch(() => {});
await page.waitForTimeout(800);
const before = await page.locator("a[href^='/closet/']").count();

await page.goto(`${BASE}/add`, { waitUntil: "domcontentloaded" });
await page.waitForResponse((r) => r.url().includes("/api/log"), { timeout: 60000 }).catch(() => {});
await page.setInputFiles("#capture-library", await shot(`${os.tmpdir()}/ang-front.jpg`, "#2f4562"));
await page.waitForResponse((r) => r.url().includes("/api/capture"), { timeout: 60000 }).catch(() => {});
await page.waitForTimeout(600);

// The wording he tripped on.
const angle = page.getByText("Another angle of this piece");
const next = page.getByText("Add next item", { exact: true });
check("'Another angle of this piece' is offered", await angle.isVisible().catch(() => false));
check("'Add next item' says next WHAT", await next.isVisible().catch(() => false));

// And the angle must land on the same garment.
const attached = page.waitForResponse((r) => /\/api\/items\/[^/]+\/photos$/.test(new URL(r.url()).pathname), { timeout: 60000 });
await page.locator("#more-" + (await page.locator('[id^="more-"]').first().getAttribute("id")).replace("more-", "")).setInputFiles(await shot(`${os.tmpdir()}/ang-back.jpg`, "#7a5c3a"));
const res = await attached.catch(() => null);
check("the angle reaches the garment", res?.status() === 200, `status ${res?.status() ?? "none"}`);

await page.goto(`${BASE}/closet`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);
const after = await page.locator("a[href^='/closet/']").count();
check("two photos, ONE garment", after - before === 1, `${before} before, ${after} after`);
check("no page errors", errs.length === 0, errs[0] ?? "none");

await page.screenshot({ path: `${os.tmpdir()}/angle-card.png` });
await b.close();
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall good");
process.exit(fails.length ? 1 : 0);
