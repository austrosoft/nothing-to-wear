/**
 * The owner's console, and the ways it could hand somebody else the keys.
 *
 * "You need a way to be able to get in and at least find who the accounts
 * are. Like, we have no manage back-end management platform? That's insane."
 * He changed the primary user's email, mistyped it, and nothing in the app could read
 * the address back to him.
 *
 * THIS IS THE MOST DANGEROUS SURFACE IN THE APP, so the test is not "the owner
 * sees the list". It is:
 *
 *   1. A NON-OWNER GETS A 404 FROM EVERY ROUTE, asserted PER ROUTE. The page
 *      gate protects the page; each POST endpoint is reachable directly, and
 *      "the UI does not show the button" has never stopped anybody. A gate
 *      added to the page and forgotten on one route is the whole failure
 *      mode, and a single assertion cannot see it.
 *   2. 404, NEVER 403 — a 403 tells a stranger the console is real and that
 *      they are one account away from it.
 *   3. IT FAILS CLOSED. With CLOTHER_OWNER_ACCOUNT unset, NOBODY is the owner,
 *      not even the first account in the table.
 *   4. THE PAGE NEVER CARRIES A HASH.
 *   5. A REFUSED CALL CHANGED NOTHING — asserted against the database, not
 *      against the status code. A route that 404s and writes anyway would
 *      pass every assertion above.
 *
 * Two servers, because the owner's id is not known until an account exists and
 * "unset means nobody" cannot be reconfigured inside a running one.
 *
 * Run:  node testing/admin.mjs
 */
import { spawn, execFileSync } from "node:child_process";
import { rmSync, writeFileSync, unlinkSync } from "node:fs";
import { chromium } from "playwright";
import { signIn, TEST_INVITE } from "./session.mjs";

const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const DIR = "/tmp/clother-admin";
const PORT = 3200;
const BASE = `http://127.0.0.1:${PORT}`;
const fails = [];
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};

/** Reads the database directly — the app deliberately exposes no account ids. */
function query(sql) {
  writeFileSync(
    "scripts/_admin-probe.mts",
    `import { sqlClient } from "@/lib/db";\n` +
      `const r = await sqlClient.execute(${JSON.stringify(sql)});\n` +
      `console.log("RESULT " + JSON.stringify(r.rows));\nprocess.exit(0);\n`,
  );
  try {
    const out = execFileSync("npx", ["tsx", "scripts/_admin-probe.mts"], {
      encoding: "utf8",
      env: { ...process.env, CLOTHER_DATA_DIR: DIR, CLOTHER_ACCOUNT: "main" },
    });
    return JSON.parse(out.match(/^RESULT (.*)$/m)[1]);
  } finally {
    unlinkSync("scripts/_admin-probe.mts");
  }
}

let server = null;

/**
 * Starts a dev server and PROVES the one answering is the one just started.
 *
 * Two traps here, and the second cost an entire misleading test run.
 *
 * `spawn("npx", ...)` starts a wrapper; killing the wrapper does not kill the
 * `next` process underneath it. So the first server survived the "restart",
 * kept the port, and went on answering — with no owner configured — while
 * every assertion about the owner failed for a reason that had nothing to do
 * with the code. Detached, and the whole process GROUP is killed.
 *
 * And polling `/api/version` for a 200 cannot tell a new server from the old
 * one on the same port. Each boot gets a unique `CLOTHER_VERSION` and the
 * poll waits for THAT string — the same trick the visual baselines use, and
 * the only way "did my restart take?" is observable from outside.
 */
let boot = 0;
async function startServer(extraEnv) {
  await stopServer();
  const stamp = `admin-boot-${++boot}`;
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
      if (body?.data?.version === stamp) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 1000));
  }

  const why = log.join("");
  /*
   * The documented gotcha, named rather than buried in a wall of Next output:
   * `next dev` refuses to start a second server against the same `.next`
   * directory. This file starts its own, so any other dev server has to be
   * stopped first — and the raw error talks about a PID and a port, which
   * reads like something is broken rather than something is in the way.
   */
  if (/Another next dev server is already running/.test(why)) {
    throw new Error(
      `Another \`next dev\` is running against this .next directory.\n` +
        `This file starts its own server on port ${PORT} — stop the other one first.`,
    );
  }
  throw new Error(`server never came up as ${stamp}:\n${why.slice(-1500)}`);
}

async function stopServer() {
  if (!server) return;
  try {
    // The GROUP, not the wrapper. See above.
    process.kill(-server.pid, "SIGKILL");
  } catch {
    server.kill("SIGKILL");
  }
  server = null;
  await new Promise((r) => setTimeout(r, 2000));
}

/** Signs in with credentials that already exist. */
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

rmSync(DIR, { recursive: true, force: true });
const browser = await chromium.launch({ executablePath: EXE });
const newCtx = () =>
  browser.newContext({ viewport: { width: 430, height: 932 } });

/* ---------------------------------------------------------------- *
 * Two accounts, and no owner configured
 * ---------------------------------------------------------------- */

await startServer({});

const c1 = await newCtx();
const p1 = await c1.newPage();
const ownerCreds = await signIn(p1, BASE, "admin-owner");

const c2 = await newCtx();
const p2 = await c2.newPage();
const strangerCreds = await signIn(p2, BASE, "admin-stranger");

const accounts = query("SELECT id, email FROM accounts ORDER BY created_at");
const ownerId = accounts.find((a) => a.email === ownerCreds.email)?.id;
const strangerId = accounts.find((a) => a.email === strangerCreds.email)?.id;
check(
  "two accounts exist",
  Boolean(ownerId && strangerId),
  `${ownerId} / ${strangerId}`,
);

// 3. FAILS CLOSED — this account is the obvious candidate and is still nobody.
const closed = await p1.evaluate(async () => (await fetch("/admin")).status);
check(
  "with no owner configured, the console does not exist",
  closed === 404,
  `status ${closed}`,
);

await c1.close();
await c2.close();

/* ---------------------------------------------------------------- *
 * Restart naming an owner
 * ---------------------------------------------------------------- */

await startServer({ CLOTHER_OWNER_ACCOUNT: ownerId });

const oc = await newCtx();
const owner = await oc.newPage();
check(
  "the owner signs in",
  await logIn(owner, ownerCreds.email, ownerCreds.password),
);

await owner.goto(`${BASE}/admin`, { waitUntil: "domcontentloaded" });
const page = await owner.locator("body").innerText();
check(
  "the owner reaches the console",
  !/not found/i.test(page) && owner.url().endsWith("/admin"),
);
check(
  "and it prints the addresses, which is the whole point of it",
  page.includes(strangerCreds.email),
  "a mistyped address is only recognisable in full",
);

// 4. Never a hash. Selected column by column; a bare select() would ship them.
const html = await owner.content();
check(
  "the page carries no password hash",
  !/password_hash|passwordHash|scrypt/i.test(html),
  "explicit columns, not select()",
);
check(
  "and no wardrobe contents",
  !/piece\s*name|garment/i.test(page) || /pieces/.test(page),
  "counts, not clothes",
);

/* ---------------------------------------------------------------- *
 * Activity: counts and times, never what anybody owns or wrote
 * ---------------------------------------------------------------- */

/*
 * Wardrobe text written straight into the stranger's closet: a look with a
 * name, an occasion and a rationale, and a wearing with a note. The section
 * must count them and print none of it.
 */
const nowS = Math.floor(Date.now() / 1000);
query(
  `INSERT INTO outfits (id, name, occasion, rationale, account_id, created_at, updated_at)
   VALUES ('act-look', 'ACTIVITY-SECRET-LOOK', 'ACTIVITY-SECRET-OCCASION', 'ACTIVITY-SECRET-WHY', '${strangerId}', ${nowS}, ${nowS})`,
);
query(
  `INSERT INTO wears (id, outfit_id, worn_on, note, created_at, account_id)
   VALUES ('act-wear', 'act-look', '2026-01-01', 'ACTIVITY-SECRET-NOTE', ${nowS}, '${strangerId}')`,
);
await owner.goto(`${BASE}/admin`, { waitUntil: "domcontentloaded" });
const activity = owner.getByTestId("activity");
const activityText = await activity.innerText().catch(() => "");
check("the owner sees an Activity section", /activity/i.test(activityText));
const strangerRow = await owner
  .locator(`[data-activity-account="${strangerId}"]`)
  .innerText()
  .catch(() => "");
check(
  "the stranger's row says when, and counts the look and the wearing",
  strangerRow.includes(strangerCreds.email) &&
    /Last active (just now|\d+ min ago)/.test(strangerRow) &&
    /Today\s+·\s+·\s+1\s+1/.test(strangerRow),
  strangerRow.replace(/\s+/g, " "),
);
const whole = await owner.content();
check(
  "and no wardrobe text reaches the page",
  !/ACTIVITY-SECRET/.test(whole),
  "a look's name, occasion, rationale and a wear note were all in the database",
);
check(
  "the day table scrolls in its own box, the page does not",
  await owner.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  ),
);

/* ---------------------------------------------------------------- *
 * The owner fixes the address — tonight's actual bug
 * ---------------------------------------------------------------- */

const fixed = "corrected@example.com";
const changed = await owner.evaluate(
  async ([id, email]) => {
    const r = await fetch("/api/admin/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accountId: id, email }),
    });
    return { status: r.status, body: await r.json() };
  },
  [strangerId, fixed],
);
check(
  "the owner can correct an address",
  changed.body?.ok === true,
  `status ${changed.status}`,
);
check(
  "and it lands in the database",
  query(`SELECT email FROM accounts WHERE id = '${strangerId}'`)[0]?.email ===
    fixed,
);

// Taking an address somebody else holds is refused, not crashed into.
const dupe = await owner.evaluate(
  async ([id, email]) => {
    const r = await fetch("/api/admin/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accountId: id, email }),
    });
    return { status: r.status, ok: (await r.json()).ok };
  },
  [strangerId, ownerCreds.email],
);
check(
  "an address another account holds is refused",
  dupe.ok === false,
  `status ${dupe.status}`,
);
check(
  "and the refusal is a 409, not a 500",
  dupe.status === 409,
  "Drizzle wraps the driver error — isUniqueConstraintError walks the cause chain",
);

// Setting a password ends that account's sessions.
const before = Number(
  query(`SELECT count(*) c FROM sessions WHERE account_id = '${strangerId}'`)[0]
    ?.c ?? 0,
);
const reset = await owner.evaluate(
  async ([id]) => {
    const r = await fetch("/api/admin/password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accountId: id, password: "a-brand-new-one" }),
    });
    return (await r.json()).ok;
  },
  [strangerId],
);
check("the owner can set a password", reset === true);
check(
  "and it signs that account out everywhere",
  Number(
    query(
      `SELECT count(*) c FROM sessions WHERE account_id = '${strangerId}'`,
    )[0]?.c,
  ) === 0,
  `${before} -> 0`,
);
check(
  "the owner's own session survives it",
  Number(
    query(`SELECT count(*) c FROM sessions WHERE account_id = '${ownerId}'`)[0]
      ?.c,
  ) > 0,
);

/* ---------------------------------------------------------------- *
 * Through the SCREEN, not through fetch
 * ---------------------------------------------------------------- */

/*
 * THE GAP THAT SHIPPED A BUG. Everything above drives the API directly, so a
 * change could land in the database perfectly while the screen went on showing
 * the old address — which is exactly what happened: nothing called
 * `router.refresh()`, the row is server-rendered, and it was reported as "I
 * keep typing it but nothing updates". Every assertion above passed.
 *
 * So this half taps the real controls and then reads what the SCREEN says.
 */
const viaUi = "through-the-ui@example.com";
await owner.goto(`${BASE}/admin`, { waitUntil: "domcontentloaded" });

const row = owner.locator(".card", { hasText: strangerId }).first();
await row.waitFor({ timeout: 20_000 });

// Hydration, same as everywhere else in this suite.
let opened = false;
for (let i = 0; i < 12 && !opened; i++) {
  await row.locator("button").first().click();
  opened = await row
    .getByRole("button", { name: /change address/i })
    .isVisible()
    .catch(() => false);
  if (!opened) await owner.waitForTimeout(400);
}
check("the row opens its controls", opened);

// The address field opens the full-screen text layer, the same as every other
// text field in the app.
await row.getByText("Edit").first().click();
await owner.locator("input, textarea").last().fill(viaUi);
await owner.getByRole("button", { name: /^Back$/ }).click();
await owner.waitForTimeout(400);

await owner.getByRole("button", { name: /change address/i }).click();
await owner.waitForTimeout(2500);

check(
  "the database has the new address",
  query(`SELECT email FROM accounts WHERE id = '${strangerId}'`)[0]?.email ===
    viaUi,
);
/*
 * THE ONE WITH TEETH. Not "did it save" — "does the screen now say what is
 * true". A row still showing the old address is the app telling him the change
 * did not happen when it did, which is worse than a plain failure.
 */
/*
 * Scoped to the ROW'S OWN HEADER, not the page body — and that distinction is
 * the assertion. Against the whole body this passed even with the refresh
 * removed, because the address just typed is still sitting in the input
 * field: the text was "on screen" while the row above it still showed the old
 * one. An assertion that passes for the wrong reason is the thing this file
 * keeps being bitten by.
 */
const header = await row.locator("button").first().innerText();
check(
  "and THE ROW says so too",
  header.includes(viaUi),
  "server-rendered row + no router.refresh() is how this shipped broken",
);
check(
  "the old address is gone from it",
  !header.includes(fixed),
  "stale props make the button invite a change that already happened",
);

/* ---------------------------------------------------------------- *
 * 1 + 2. A non-owner gets a 404 from EVERY route
 * ---------------------------------------------------------------- */

const sc = await newCtx();
const stranger = await sc.newPage();
check(
  "the other account signs in with its new password",
  await logIn(stranger, viaUi, "a-brand-new-one"),
);

const routes = [
  ["the page", "/admin", null],
  [
    "the email route",
    "/api/admin/email",
    { accountId: ownerId, email: "taken@example.com" },
  ],
  [
    "the password route",
    "/api/admin/password",
    { accountId: ownerId, password: "stolen-access" },
  ],
  // reset-01: a link that sets the owner's password is the console's biggest key.
  ["the reset-link route", "/api/admin/reset-link", { accountId: ownerId }],
];

for (const [label, path, body] of routes) {
  const got = await stranger.evaluate(
    async ([p, b]) => {
      const r = await fetch(
        p,
        b
          ? {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(b),
            }
          : undefined,
      );
      return r.status;
    },
    [path, body],
  );
  check(`a non-owner gets 404 from ${label}`, got === 404, `status ${got}`);
  check(`and never 403 from ${label}`, got !== 403, "403 confirms it is real");
}

/*
 * 5. THE ASSERTION THE STATUS CODES CANNOT MAKE. A route that answers 404 and
 * writes anyway passes every check above this line.
 */
check(
  "and none of that changed anything",
  query(`SELECT email FROM accounts WHERE id = '${ownerId}'`)[0]?.email ===
    ownerCreds.email,
  "a 404 that still writes would pass every assertion above",
);
check(
  "nor the owner's password",
  await logIn(
    await (await newCtx()).newPage(),
    ownerCreds.email,
    ownerCreds.password,
  ),
);

await browser.close();
await stopServer();
rmSync(DIR, { recursive: true, force: true });
console.log(
  fails.length ? `\n${fails.length} FAILED: ${fails.join(", ")}` : "\nall good",
);
process.exit(fails.length ? 1 : 0);
