/**
 * Mix & match, exercised rather than looked at.
 *
 * Fill a slot, confirm the garment lands in it, confirm the remove control is
 * a real 44px tap target and not just a 22px dot of ink, and confirm removing
 * puts the slot back. Also asserts no slot label ends in "+", which is what
 * "Accessories+" looked like before the marker was dropped.
 *
 * Run:
 *   CLOTHER_DATA_DIR=/tmp/clother-e2e CLOTHER_INVITE_CODE=test-invite npx next dev -p 3100
 *   npm i playwright && node testing/build-flow.mjs
 */
import os from "node:os";
import { chromium } from "playwright";
import { signIn } from "./session.mjs";
const BASE = "http://localhost:3100";
const b = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome" });
const page = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage();

// Accounts exist now: without this every goto below lands on /login.
await signIn(page, BASE, "build-flow");
const fails = [];
const check = (n, ok, d="") => { console.log(`${ok?"ok  ":"FAIL"}  ${n}${d?" — "+d:""}`); if(!ok) fails.push(n); };
const errs = []; page.on("pageerror", e => errs.push(String(e).slice(0,160)));

/*
 * Seed the two garments this drives. They used to have to already exist, which
 * meant the test passed or failed on the contents of somebody's closet — and
 * failed outright on any fresh data directory. An account starts empty now, so
 * the fixtures come from the test.
 */
for (const [name, category] of [["Navy top", "top"], ["Tan bottom", "bottom"]]) {
  await page.evaluate(
    async ([n, c]) => {
      await fetch("/api/items", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: n, category: c }),
      });
    },
    [name, category],
  );
}

await page.goto(`${BASE}/build`, { waitUntil: "networkidle" });
await page.waitForTimeout(600);

const labels = await page.$$eval("p", els => els.map(e => e.textContent.trim()).filter(Boolean));
check("no 'Accessories+' label", !labels.some(l => l.endsWith("+")), labels.filter(l=>l.endsWith("+")).join(",") || "none end with +");

// Tap the Tops slot.
await page.getByRole("button", { name: /add tops/i }).click();
await page.waitForTimeout(900);
const picker = await page.getByText(/Navy top|Tan bottom/).first().isVisible().catch(()=>false);
check("tapping a slot opens the picker", picker);

await page.getByText("Navy top", { exact: false }).first().click();
await page.waitForTimeout(900);

const filled = await page.getByRole("button", { name: /Tops: .*Swap/i }).count();
check("the chosen garment lands in the slot", filled > 0, `${filled} filled slot(s)`);

const remove = page.getByRole("button", { name: /^Remove /i }).first();
check("a remove control appears", await remove.isVisible().catch(()=>false));
const rbox = await remove.boundingBox().catch(()=>null);
check("remove control is a real tap target", !!rbox && rbox.width >= 40 && rbox.height >= 40,
  rbox ? `${Math.round(rbox.width)}x${Math.round(rbox.height)}` : "no box");

await remove.click();
await page.waitForTimeout(700);
check("removing empties the slot again", (await page.getByRole("button", { name: /add tops/i }).count()) > 0);
check("no uncaught page errors", errs.length === 0, errs.join(" | "));

await page.getByRole("button", { name: /add tops/i }).click();
await page.waitForTimeout(700);
await page.getByText("Navy top", { exact: false }).first().click();
await page.waitForTimeout(800);
// Into the system temp dir, not the repo. A test that leaves a file in the
// working tree turns every later `git status` into a thing to look at, and
// eventually somebody commits it.
await page.screenshot({ path: `${os.tmpdir()}/clother-build-filled.png` });
await b.close();
console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(", ")}` : "\nall good");
process.exit(fails.length ? 1 : 0);
