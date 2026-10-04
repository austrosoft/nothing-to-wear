/**
 * The password reset (reset-01): a one-time link the owner makes in /admin.
 *
 * No email path — the owner's call: Railway blocks SMTP below Pro, and admin
 * links cover ~5 resets a year. So the assertions are about the LINK:
 *
 *   1. A NON-OWNER GETS 404 from the route that makes one, and it wrote nothing.
 *   2. The owner gets one in ONE TAP, it is on screen once, and a reload loses it.
 *   3. It sets a password, signs that browser in, says so where she lands — and
 *      KILLS AN OLDER SESSION (a second cookie jar gets 401).
 *   4. A too-short password does NOT spend it.
 *   5. It works ONCE. A second use, an expired one and a superseded one all get
 *      the same "expired or already used" card.
 *   6. The database never holds the raw token.
 *   7. The signed-out pages are reachable signed-out, and /forgot is a sentence.
 *   8. The reset POST's rate limit trips.
 *
 * Starts its own dev servers on 3210 (stop any other `next dev` first), with
 * CLOTHER_INVITE_CODE=test-invite. Two boots, because the owner's id is only
 * known once an account exists.
 *
 * Run:  node testing/password-reset-flow.mjs           # assertions
 *       node testing/password-reset-flow.mjs --shots   # + screenshots into coordination/ux/reset-01/
 */
import { spawn, execFileSync } from "node:child_process";
import { rmSync, writeFileSync, unlinkSync, mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { signIn, TEST_INVITE } from "./session.mjs";

const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const DIR = "/tmp/clother-reset-flow";
const PORT = 3210;
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = process.argv.includes("--shots") ? "coordination/ux/reset-01" : null;
const fails = [];
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};

function query(sql) {
  writeFileSync(
    "scripts/_reset-flow-probe.mts",
    `import { sqlClient } from "@/lib/db";\n` +
      `const r = await sqlClient.execute(${JSON.stringify(sql)});\n` +
      `console.log("RESULT " + JSON.stringify(r.rows));\nprocess.exit(0);\n`,
  );
  try {
    const out = execFileSync("npx", ["tsx", "scripts/_reset-flow-probe.mts"], {
      encoding: "utf8",
      env: { ...process.env, CLOTHER_DATA_DIR: DIR, CLOTHER_ACCOUNT: "main" },
    });
    return JSON.parse(out.match(/^RESULT (.*)$/m)[1]);
  } finally {
    unlinkSync("scripts/_reset-flow-probe.mts");
  }
}

/* Same server dance as admin.mjs: a unique stamp per boot, the GROUP killed. */
let server = null;
let boot = 0;
async function startServer(extraEnv) {
  await stopServer();
  const stamp = `reset-boot-${++boot}`;
  server = spawn("npx", ["next", "dev", "-p", String(PORT)], {
    env: {
      ...process.env,
      CLOTHER_DATA_DIR: DIR,
      CLOTHER_INVITE_CODE: TEST_INVITE,
      CLOTHER_VERSION: stamp,
      ...extraEnv,
    },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  const log = [];
  server.stdout.on("data", (d) => log.push(String(d)));
  server.stderr.on("data", (d) => log.push(String(d)));
  for (let i = 0; i < 90; i++) {
    try {
      const body = await (await fetch(`${BASE}/api/version`)).json();
      if (body?.data?.version === stamp) return log;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`server never came up as ${stamp}:\n${log.join("").slice(-1500)}`);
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

async function logIn(page, email, password) {
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  const leaving = page
    .waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20_000 })
    .then(() => true)
    .catch(() => false);
  await page.getByRole("button", { name: /sign in/i }).click();
  return leaving;
}

async function shoot(page, name) {
  if (!SHOTS) return;
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${SHOTS}/${name}-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

const noHorizontalScroll = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

const makeLink = (page, accountId) =>
  page.evaluate(async (id) => {
    const r = await fetch("/api/admin/reset-link", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accountId: id }),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, accountId);

rmSync(DIR, { recursive: true, force: true });
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const browser = await chromium.launch({ executablePath: EXE });
const newCtx = () => browser.newContext({ viewport: { width: 430, height: 932 } });

/* ---------------------------------------------------------------- *
 * Two accounts, then a boot naming the owner
 * ---------------------------------------------------------------- */

await startServer({});
const c0 = await newCtx();
const ownerCreds = await signIn(await c0.newPage(), BASE, "reset-owner");
await c0.close();

// The person who forgets. This context stays signed in: it is the OLDER session.
const oldCtx = await newCtx();
const oldPage = await oldCtx.newPage();
const herCreds = await signIn(oldPage, BASE, "reset-her");

const accounts = query("SELECT id, email FROM accounts");
const ownerId = accounts.find((a) => a.email === ownerCreds.email)?.id;
const herId = accounts.find((a) => a.email === herCreds.email)?.id;
check("two accounts exist", Boolean(ownerId && herId));

const serverLog = await startServer({ CLOTHER_OWNER_ACCOUNT: ownerId });

// Through the context's own cookie jar, not page.evaluate: a page left open
// across a server restart gets reloaded by the dev client mid-evaluate.
const itemsStatus = async (page) =>
  (await page.context().request.get(`${BASE}/api/items`, { maxRedirects: 0 })).status();
check("her older session works before the reset", (await itemsStatus(oldPage)) === 200);

/* ---------------------------------------------------------------- *
 * 7. Signed out: login -> Forgot password? -> a sentence
 * ---------------------------------------------------------------- */

const anonCtx = await newCtx();
const anon = await anonCtx.newPage();
await anon.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
await shoot(anon, "1-login");
const forgot = anon.getByRole("link", { name: "Forgot password?" });
check("login has a Forgot password? link", await forgot.isVisible());
const box = await forgot.boundingBox();
check("and it is a 44px tap target", (box?.height ?? 0) >= 44, `${box?.height}px`);
await forgot.click();
await anon.waitForURL((u) => u.pathname === "/forgot", { timeout: 20_000 });
const forgotText = await anon.locator("body").innerText();
check(
  "/forgot opens signed-out and says what to do",
  forgotText.includes("Ask the person who invited you for a reset link. It works once, for an hour."),
);
check("/forgot has no form to fill", (await anon.locator("form input").count()) === 0);
check("/forgot does not scroll sideways", await noHorizontalScroll(anon));
await shoot(anon, "2-forgot");

await anon.goto(`${BASE}/reset?token=made-up`, { waitUntil: "domcontentloaded" });
check(
  "/reset opens signed-out, and a made-up token gets the expired card",
  anon.url().includes("/reset") && (await anon.getByTestId("reset-dead").isVisible()),
);
check(
  "the card says it plainly and links to /forgot",
  (await anon.getByTestId("reset-dead").innerText()).includes("This link has expired or was already used.") &&
    (await anon.getByRole("link", { name: /get a new link/i }).getAttribute("href")) === "/forgot",
);
await shoot(anon, "5-reset-expired");

/* ---------------------------------------------------------------- *
 * 1. Non-owner: 404, and nothing written
 * ---------------------------------------------------------------- */

await oldPage.goto(`${BASE}/forgot`, { waitUntil: "domcontentloaded" });
const strangerTry = await makeLink(oldPage, ownerId);
check("a non-owner gets 404 from /api/admin/reset-link", strangerTry.status === 404, `status ${strangerTry.status}`);
check(
  "and it wrote no link",
  Number(query("SELECT count(*) c FROM password_resets")[0].c) === 0,
);
const signedOutTry = await anon.evaluate(async () => {
  const r = await fetch("/api/admin/reset-link", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ accountId: "x" }),
  });
  return r.status;
});
check("signed out, the route is behind the front door", signedOutTry === 401, `status ${signedOutTry}`);

/* ---------------------------------------------------------------- *
 * 2. The owner: one tap, on screen once
 * ---------------------------------------------------------------- */

const ownerCtx = await newCtx();
const owner = await ownerCtx.newPage();
check("the owner signs in", await logIn(owner, ownerCreds.email, ownerCreds.password));
await owner.goto(`${BASE}/admin`, { waitUntil: "domcontentloaded" });
const row = owner.locator(".card", { hasText: herId }).first();
await row.waitFor({ timeout: 20_000 });
let opened = false;
for (let i = 0; i < 12 && !opened; i++) {
  await row.locator("button").first().click();
  opened = await row.getByRole("button", { name: /make reset link/i }).isVisible().catch(() => false);
  if (!opened) await owner.waitForTimeout(400);
}
check("the row offers Make reset link", opened);
const makeBtn = row.getByRole("button", { name: /make reset link/i });
const solid = await makeBtn.evaluate((el) => getComputedStyle(el).backgroundColor);
const accentSolid = await owner.evaluate(() => {
  const probe = document.createElement("div");
  probe.className = "bg-accent";
  document.body.append(probe);
  const c = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return c;
});
check("and it is not the solid accent", solid !== accentSolid, `${solid} vs ${accentSolid}`);
await makeBtn.click();
const linkBox = row.getByTestId("reset-link");
await linkBox.waitFor({ timeout: 15_000 });
const linkText = await linkBox.innerText();
const link = linkText.match(/https?:\/\/\S+\/reset\?token=[\w-]+/)?.[0];
check("one tap shows a /reset link", Boolean(link), linkText);
check("with Works once, for 1 hour.", linkText.includes("Works once, for 1 hour."));
check("and a Copy button", await row.getByRole("button", { name: "Copy" }).isVisible());
check("the admin screen does not scroll sideways", await noHorizontalScroll(owner));
if (SHOTS) await row.scrollIntoViewIfNeeded();
await shoot(owner, "6-admin-link");

const token = new URL(link).searchParams.get("token");
const stored = query(`SELECT token_hash, created_by, expires_at - created_at ttl FROM password_resets WHERE account_id = '${herId}'`);
check("6. the database holds a hash, never the token", stored.length === 1 && stored[0].token_hash !== token && !JSON.stringify(stored).includes(token));
check("made by the owner, for one hour", stored[0]?.created_by === "owner" && Number(stored[0]?.ttl) === 3600);
check("the token never reaches the server log", !serverLog.join("").includes(token));

await owner.reload({ waitUntil: "domcontentloaded" });
check("a reload does not show the link again", !(await owner.content()).includes(token));

/* ---------------------------------------------------------------- *
 * 3 + 4. Using it
 * ---------------------------------------------------------------- */

const useCtx = await newCtx();
const use = await useCtx.newPage();
await use.goto(link.replace(/^https?:\/\/[^/]+/, BASE), { waitUntil: "domcontentloaded" });
check("the link opens the new-password form signed-out", await use.locator("#password").isVisible());
check("the form does not scroll sideways", await noHorizontalScroll(use));
await shoot(use, "4-reset-form");

await use.locator("#password").evaluate((el) => el.removeAttribute("minlength"));
await use.locator("#password").fill("short");
await use.getByRole("button", { name: "Set new password" }).click();
await use.waitForLoadState("domcontentloaded");
await use.locator("text=At least 8 characters").first().waitFor({ timeout: 15_000 });
check(
  "4. a too-short password is refused on the same screen",
  (await use.locator("p.text-danger").innerText().catch(() => "")).includes("At least 8 characters"),
);
check(
  "and did NOT spend the link",
  (await use.locator("#password").isVisible()) &&
    query(`SELECT used_at FROM password_resets WHERE account_id = '${herId}'`)[0]?.used_at === null,
);

const newPassword = "a-fresh-start-123";
await use.locator("#password").fill(newPassword);
await Promise.all([
  use.waitForURL((u) => u.pathname === "/closet", { timeout: 30_000 }),
  use.getByRole("button", { name: "Set new password" }).click(),
]);
check("3. the link signs her in and lands on the closet", use.url().includes("/closet"));
const done = use.getByTestId("reset-done");
await done.waitFor({ timeout: 20_000 }).catch(() => {});
check(
  "with one line saying so, inside the viewport",
  (await done.isVisible()) &&
    (await done.innerText()).includes("Password changed") &&
    ((await done.boundingBox())?.y ?? 9999) < 932,
);
check("and she is really signed in", (await itemsStatus(use)) === 200);
check("the OLDER session is dead (401)", (await itemsStatus(oldPage)) === 401);
check(
  "exactly one session remains for her: the new one",
  Number(query(`SELECT count(*) c FROM sessions WHERE account_id = '${herId}'`)[0].c) === 1,
);
const fresh = await (await newCtx()).newPage();
check("the new password signs in", await logIn(fresh, herCreds.email, newPassword));
const stale = await (await newCtx()).newPage();
check("the old one does not", !(await logIn(stale, herCreds.email, herCreds.password)));

/* ---------------------------------------------------------------- *
 * 5. Once, an hour, the newest
 * ---------------------------------------------------------------- */

const again = await (await newCtx()).newPage();
await again.goto(`${BASE}/reset?token=${token}`, { waitUntil: "domcontentloaded" });
check("5. a used link shows the expired card", await again.getByTestId("reset-dead").isVisible());
const replay = await again.evaluate(async (tok) => {
  const body = new FormData();
  body.set("token", tok);
  body.set("password", "someone-elses-idea");
  const r = await fetch("/api/password/reset", { method: "POST", body, redirect: "manual" });
  return { type: r.type, status: r.status };
}, token);
const afterReplay = await (await newCtx()).newPage();
check(
  "and posting it again changes nothing",
  replay.status === 0 || replay.status === 303 ? await logIn(afterReplay, herCreds.email, newPassword) : false,
  JSON.stringify(replay),
);

const first = (await makeLink(owner, herId)).body?.data?.link;
const second = (await makeLink(owner, herId)).body?.data?.link;
const firstTok = new URL(first).searchParams.get("token");
const secondTok = new URL(second).searchParams.get("token");
await again.goto(`${BASE}/reset?token=${firstTok}`, { waitUntil: "domcontentloaded" });
check("a newer link kills the older unused one", await again.getByTestId("reset-dead").isVisible());

query(`UPDATE password_resets SET expires_at = ${Math.floor(Date.now() / 1000) - 1} WHERE used_at IS NULL`);
await again.goto(`${BASE}/reset?token=${secondTok}`, { waitUntil: "domcontentloaded" });
check("an expired link shows the expired card", await again.getByTestId("reset-dead").isVisible());

/* ---------------------------------------------------------------- *
 * 8. The rate limit on the reset POST
 * ---------------------------------------------------------------- */

const limited = await anon.evaluate(async () => {
  let last = "";
  for (let i = 0; i < 25; i++) {
    const body = new FormData();
    body.set("token", "guess-" + i);
    body.set("password", "long-enough-pw");
    const r = await fetch("/api/password/reset", { method: "POST", body });
    last = r.url;
  }
  return last;
});
check("8. guessing at the reset route trips the limit", /Too%20many|Too\+many|Too many/.test(decodeURIComponent(limited)), limited);

await browser.close();
await stopServer();
rmSync(DIR, { recursive: true, force: true });
console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
process.exit(fails.length ? 1 : 0);
