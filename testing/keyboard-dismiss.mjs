/**
 * Enter and Escape must lower the keyboard without eating what was typed.
 *
 * The fields carry enterKeyHint="done" so iOS paints a Done key; before this
 * was wired up, pressing it did nothing and the keyboard stayed up covering the
 * rest of the form. The two negative cases matter as much as the positive ones:
 * dismissing must not discard the text, and Enter inside a textarea must still
 * make a new line, because styleDescription is prose.
 *
 * Run:
 *   CLOTHER_DATA_DIR=/tmp/clother-e2e npx next dev -p 3100
 *   npm i playwright && node testing/keyboard-dismiss.mjs
 */
import { chromium } from "playwright";
import { signIn } from "./session.mjs";
const BASE = "http://localhost:3100";
const b = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome" });
const page = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage();

// Accounts exist now: without this every goto below lands on /login.
await signIn(page, BASE, "keyboard-dismiss");
const active = () => page.evaluate(() => document.activeElement?.tagName ?? "none");
const fails = [];
const check = (n, ok, d="") => { console.log(`${ok?"ok  ":"FAIL"}  ${n}${d?" — "+d:""}`); if(!ok) fails.push(n); };

const items = await (await fetch(`${BASE}/api/items`)).json();
const id = items.data.items[0].id;
await page.goto(`${BASE}/closet/${id}`, { waitUntil: "networkidle" });
await page.waitForTimeout(600);

const name = page.getByLabel("Name", { exact: true });
await name.click(); await name.fill("Navy tee");
await page.keyboard.press("Enter"); await page.waitForTimeout(300);
check("Enter dismisses the Name field", (await active()) !== "INPUT", `focus=${await active()}`);
check("Enter does not discard what was typed", (await name.inputValue()) === "Navy tee", await name.inputValue());

await name.click(); await page.waitForTimeout(200);
await page.keyboard.press("Escape"); await page.waitForTimeout(300);
check("Escape dismisses the Name field", (await active()) !== "INPUT", `focus=${await active()}`);
check("Escape does not discard what was typed", (await name.inputValue()) === "Navy tee", await name.inputValue());

// Prose must keep its newlines.
const ta = page.locator("textarea").first();
if (await ta.count()) {
  await ta.click(); await ta.fill("one");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("two");
  await page.waitForTimeout(200);
  check("Enter still makes a new line in a textarea", (await ta.inputValue()).includes("\n"), JSON.stringify(await ta.inputValue()));
  check("textarea keeps focus after Enter", (await active()) === "TEXTAREA", `focus=${await active()}`);
}
await b.close();
console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(", ")}` : "\nall good");
process.exit(fails.length ? 1 : 0);
