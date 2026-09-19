/**
 * The app is called "Nothing to Wear", and a rename is either complete or it
 * is a bug with a long fuse.
 *
 * "One thing I'd like to do is change the app's name from Clother to 'Nothing
 * to Wear'. And that's a fun, fun little name."
 *
 * A stray old name on the signup screen in three weeks is exactly the kind of
 * thing nobody notices until he does, so this walks the screens a person
 * actually sees and fails on the old word. It reads RENDERED PAGES rather than
 * grepping the source, because the source is full of the old name on purpose —
 * the cookie, the hash namespace, the database filename, the environment
 * variables — and a grep over `src/` would either fail for ever or have to
 * carry an exclusion list that quietly grows until it excludes a real bug.
 *
 * THE SECOND HALF IS THE ONE WITH TEETH, and it asserts the opposite thing:
 * the machinery must STILL answer to the old name. `clother.session.v1:` is
 * what session tokens are hashed under and `clother_session` is the cookie a
 * live browser already holds. Renaming either signs everybody out at once,
 * mid-upload, with nothing on screen to say why — so "it still works" is
 * asserted by signing in and reading a closet, which is the only proof that
 * matters.
 *
 * Run:
 *   CLOTHER_DATA_DIR=/tmp/clother-wear CLOTHER_INVITE_CODE=test-invite npx next dev -p 3100
 *   node testing/naming.mjs
 */
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { signIn, TEST_INVITE } from "./session.mjs";

const BASE = "http://localhost:3100";
const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const OLD = /clother/i;
const fails = [];
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};

const browser = await chromium.launch({ executablePath: EXE });
const ctx = await browser.newContext({ viewport: { width: 430, height: 932 } });
const page = await ctx.newPage();

/* ---------------------------------------------------------------- *
 * Signed out: the two screens a stranger sees
 * ---------------------------------------------------------------- */

for (const path of ["/login", "/signup"]) {
  await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
  const text = await page.locator("body").innerText();
  const title = await page.title();
  check(
    `${path} does not say the old name`,
    !OLD.test(text),
    OLD.exec(text)?.[0] ?? "",
  );
  check(
    `${path}'s tab title is the new one`,
    /Nothing to Wear/.test(title),
    title,
  );
}

/* ---------------------------------------------------------------- *
 * The manifest, which is what the home-screen icon reads
 * ---------------------------------------------------------------- */

const manifest = await page.evaluate(async () =>
  (await fetch("/manifest.webmanifest")).json(),
);
check(
  "the installed app is named properly",
  manifest.name === "Nothing to Wear",
  manifest.name,
);
/*
 * NOT the full name, and this is a real constraint rather than a preference:
 * iOS truncates the label under the icon around twelve characters, so
 * "Nothing to Wear" renders as "Nothing to W…" — a name cut mid-word on the
 * one screen everybody sees.
 */
check(
  "the icon label fits under an icon",
  manifest.short_name.length <= 12,
  `"${manifest.short_name}" is ${manifest.short_name.length} characters`,
);

/* ---------------------------------------------------------------- *
 * Signed in: every screen with a wardrobe behind it
 * ---------------------------------------------------------------- */

await signIn(page, BASE, "naming");

for (const path of [
  "/closet",
  "/add",
  "/stylist",
  "/build",
  "/outfits",
  "/account",
]) {
  await page.goto(`${BASE}${path}`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(400);
  const text = await page.locator("body").innerText();
  check(
    `${path} does not say the old name`,
    !OLD.test(text),
    OLD.exec(text)?.[0] ?? "",
  );
}

// The empty-closet copy is its own string and only renders with no garments,
// which is exactly the sort of screen a rename misses.
const empty = await page.evaluate(async () => {
  const r = await fetch("/closet?q=zzzznothingmatchesthis");
  return r.text();
});
check(
  "and neither does the empty state",
  !OLD.test(empty.replace(/CLOTHER_\w+/g, "")),
);

/* ---------------------------------------------------------------- *
 * The machinery still answers to the old name
 * ---------------------------------------------------------------- */

/*
 * Asserted on the SOURCE deliberately, unlike everything above. These two
 * strings are unobservable from outside — a session works either way until the
 * day somebody changes them, and then every browser in the world is signed out
 * at once. The test has to name them for the next person holding a
 * find-and-replace.
 */
const auth = readFileSync("src/lib/auth.ts", "utf8");
const cookie = readFileSync("src/lib/session-cookie.ts", "utf8");
check(
  "the token hash namespace is untouched",
  auth.includes("clother.session.v1:"),
  "renaming it invalidates every session ever issued",
);
check(
  "and so is the cookie's name",
  cookie.includes('"clother_session"'),
  "renaming it signs out every live browser, mid-upload",
);

// And the proof that neither is merely present but bypassed: a session issued
// under those names still reads a closet.
const closet = await page.evaluate(async () => {
  const r = await fetch("/api/items");
  return { status: r.status, ok: (await r.json()).ok };
});
check(
  "a session still opens a closet",
  closet.status === 200 && closet.ok === true,
  `status ${closet.status}`,
);

// A brand new account too — signup writes a cookie under the same name.
const fresh = await browser.newContext({
  viewport: { width: 430, height: 932 },
});
const freshPage = await fresh.newPage();
await freshPage.goto(`${BASE}/signup`, { waitUntil: "domcontentloaded" });
const signedUp = await freshPage.evaluate(async (invite) => {
  const form = new URLSearchParams({
    email: `naming-${Date.now()}@example.com`,
    password: "correct horse battery",
    invite,
    styleFor: "women",
  });
  const r = await fetch("/api/signup", {
    method: "POST",
    body: form,
    redirect: "manual",
  });
  return r.status;
}, TEST_INVITE);
check(
  "a new closet can still be made",
  signedUp === 303 || signedUp === 0,
  `status ${signedUp}`,
);

console.log(
  fails.length ? `\n${fails.length} FAILED: ${fails.join(", ")}` : "\nall good",
);
await browser.close();
process.exit(fails.length ? 1 : 0);
