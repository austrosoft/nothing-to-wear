/**
 * Two accounts, and the assertion that each is blind to the other.
 *
 * This is the test the account port exists for. Everything else — signup,
 * login, sessions — is plumbing that either works or obviously does not; THIS
 * is the property that fails silently, shows nobody an error, and is
 * catastrophic when it breaks.
 *
 * So it is written as negative controls. Every check below is "B cannot", and
 * each one is paired with the corresponding "A can", because a test that only
 * asserts a 404 passes just as well against an app that is completely broken.
 *
 * Run:
 *   CLOTHER_DATA_DIR=/tmp/clother-iso CLOTHER_INVITE_CODE=test-invite npx next dev -p 3100
 *   node testing/isolation.mjs
 */
import { chromium } from "playwright";
import { TEST_INVITE } from "./session.mjs";

const BASE = "http://localhost:3100";
const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const fails = [];
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};

const browser = await chromium.launch({ executablePath: EXE });

/** A signed-up person, in a browser context of their own. */
async function person(label) {
  const ctx = await browser.newContext({ viewport: { width: 430, height: 932 } });
  const page = await ctx.newPage();
  const stamp = `${label}${Date.now()}`;

  await page.goto(`${BASE}/signup`, { waitUntil: "domcontentloaded" });
  // Signup is invite-gated now; the code comes from the environment, never
  // from this repository. See testing/invite.mjs.
  await page.locator("#invite").fill(TEST_INVITE);
  await page.locator("#name").fill(`ZZ ${label}`);
  await page.locator("#email").fill(`zz-${stamp}@example.com`);
  await page.locator("#password").fill(`password-${stamp}`);
  /*
   * Required at signup now — it changes every suggestion, so it is asked
   * before the first request rather than in settings afterwards. The input is
   * sr-only inside its label, so the label is what a thumb hits.
   */
  await page.getByText("Womenswear", { exact: true }).click();
  await Promise.all([
    page.waitForURL((u) => !u.pathname.startsWith("/signup"), { timeout: 30000 }),
    page.getByRole("button", { name: /make my closet/i }).click(),
  ]);

  const api = (path, init) =>
    page.evaluate(
      async ([p, i]) => {
        const r = await fetch(p, i);
        return { status: r.status, body: await r.json().catch(() => null) };
      },
      [path, init],
    );

  return {
    label,
    page,
    ctx,
    api,
    email: `zz-${stamp}@example.com`,
    password: `password-${stamp}`,
  };
}

const a = await person("Ava");
const b = await person("Ben");
check("two people can each make a closet", a.page.url().includes("/add") && b.page.url().includes("/add"));

/* ---- A puts a garment and a photo in hers -------------------------------- */

const created = await a.api("/api/items", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ name: "ZZ-ISO Ava's silk shirt", category: "top" }),
});
const itemId = created.body?.data?.id;
check("A can create a garment", Boolean(itemId), itemId ?? `status ${created.status}`);

// A real upload, so there is an image id to try to steal.
const upload = await a.page.evaluate(async () => {
  // A 1x1 PNG is a valid image sharp can decode.
  const bytes = Uint8Array.from(
    atob(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    ),
    (c) => c.charCodeAt(0),
  );
  const form = new FormData();
  form.append("files", new Blob([bytes], { type: "image/png" }), "dot.png");
  const r = await fetch("/api/images", { method: "POST", body: form });
  return { status: r.status, body: await r.json().catch(() => null) };
});
// The route answers with an ARRAY — it accepts several photos at once.
const imageId = upload.body?.data?.[0]?.id;
check("A can upload a photo", Boolean(imageId), imageId ?? `status ${upload.status} ${JSON.stringify(upload.body).slice(0, 120)}`);

const aSees = await a.api("/api/items");
check(
  "A sees her own garment",
  (aSees.body?.data?.items ?? []).some((i) => i.id === itemId),
  `${(aSees.body?.data?.items ?? []).length} in her closet`,
);

if (imageId) {
  const own = await a.page.evaluate(async (id) => (await fetch(`/api/images/${id}`)).status, imageId);
  check("A can fetch her own photo", own === 200, `status ${own}`);
}

/* ---- and B can reach none of it ------------------------------------------ */

const bSees = await b.api("/api/items");
check(
  "B's closet is empty, not A's",
  (bSees.body?.data?.items ?? []).length === 0,
  `${(bSees.body?.data?.items ?? []).length} garments`,
);

const stolenItem = await b.api(`/api/items/${itemId}`);
check("B cannot read A's garment by id", stolenItem.status === 404, `status ${stolenItem.status}`);

if (imageId) {
  /*
   * THE ONE WITH TEETH. Image ids are printed in the HTML of every closet page,
   * so this was never even guesswork — reading someone's page source was
   * enough. 404 rather than 403, so the answer does not confirm the id is real.
   */
  const stolenImage = await b.page.evaluate(
    async (id) => (await fetch(`/api/images/${id}`)).status,
    imageId,
  );
  check("B cannot fetch A's photo", stolenImage === 404, `status ${stolenImage}`);
}

const stolenProgress = await b.api("/api/progress");
check(
  "B's counts are B's",
  stolenProgress.body?.data?.toReview === 0 && stolenProgress.body?.data?.failed === 0,
  JSON.stringify(stolenProgress.body?.data ?? {}),
);

/* ---- and nobody at all reaches anything ---------------------------------- */

const anon = await browser.newContext();
const anonPage = await anon.newPage();
/*
 * Land on the login page FIRST. A fetch from about:blank is cross-origin and
 * throws, which the first version of this caught and scored as a pass — a
 * check that reported "refused" because the browser refused to make the
 * request at all, not because the server refused to answer it.
 */
await anonPage.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
const anonItems = await anonPage.evaluate(async () => (await fetch("/api/items")).status);
check("a signed-out request is refused", anonItems === 401, `status ${anonItems}`);

const anonCloset = await anonPage.goto(`${BASE}/closet`, { waitUntil: "domcontentloaded" });
check(
  "a signed-out browser lands on the login screen",
  anonPage.url().includes("/login"),
  `${anonPage.url()} (${anonCloset?.status()})`,
);

/* ---- changing a password kicks every other device out -------------------- */

/*
 * The reason this route exists: the owner's password was set from an
 * environment variable, so without a way to change it he was stuck with it.
 *
 * The assertion that matters is not that the new password works — it is that
 * A's OTHER browser stops working. Changing a password is what you do when you
 * think someone else has it, so a session left alive somewhere else is the one
 * outcome it must not produce.
 */
const aElsewhere = await browser.newContext();
const aElsewherePage = await aElsewhere.newPage();
await aElsewherePage.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
await aElsewherePage.locator("#email").fill(a.email);
await aElsewherePage.locator("#password").fill(a.password);
await Promise.all([
  aElsewherePage.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }),
  aElsewherePage.getByRole("button", { name: /sign in/i }).click(),
]);
const secondDevice = await aElsewherePage.evaluate(async () => (await fetch("/api/items")).status);
check("A can sign in on a second device", secondDevice === 200, `status ${secondDevice}`);

await a.page.goto(`${BASE}/account`, { waitUntil: "domcontentloaded" });
await a.page.locator("#current").fill(a.password);
await a.page.locator("#next").fill(`${a.password}-changed`);
await Promise.all([
  a.page.waitForURL(/changed=1/, { timeout: 30000 }),
  a.page.getByRole("button", { name: /change password/i }).click(),
]);
const stillHers = await a.page.evaluate(async () => (await fetch("/api/items")).status);
check("the browser that changed it stays signed in", stillHers === 200, `status ${stillHers}`);

const otherDeviceNow = await aElsewherePage.evaluate(
  async () => (await fetch("/api/items")).status,
);
check("and every other device is signed out", otherDeviceNow === 401, `status ${otherDeviceNow}`);

/*
 * Driven as a real form submission rather than a fetch. `redirect: "manual"`
 * gives an opaque-redirect response whose headers a page cannot read, so the
 * first version of this asked for a Location it was never going to be handed
 * and scored the empty string as a failure — a check measuring the fetch API
 * rather than the app.
 */
await aElsewherePage.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
await aElsewherePage.locator("#email").fill(a.email);
await aElsewherePage.locator("#password").fill(a.password);
await aElsewherePage.getByRole("button", { name: /sign in/i }).click();
await aElsewherePage.waitForURL(/\/login/, { timeout: 20000 }).catch(() => {});
check(
  "the old password no longer works",
  aElsewherePage.url().includes("error"),
  aElsewherePage.url(),
);

// And the new one does, which is what makes the check above mean something.
await aElsewherePage.locator("#email").fill(a.email);
await aElsewherePage.locator("#password").fill(`${a.password}-changed`);
await Promise.all([
  aElsewherePage.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }),
  aElsewherePage.getByRole("button", { name: /sign in/i }).click(),
]);
check(
  "the new one does",
  !aElsewherePage.url().includes("/login"),
  aElsewherePage.url(),
);

/* ---- a failed password change says so at the top, and names itself -------- */

/*
 * One `?error=` for two forms is the bug underneath the bug: even placed
 * correctly, a password failure would surface on the details form. So each
 * form carries its own key and the banner names the action.
 */
await a.page.goto(`${BASE}/account`, { waitUntil: "domcontentloaded" });
await a.page.locator("#current").fill("not-the-password");
await a.page.locator("#next").fill("another-password-entirely");
await Promise.all([
  a.page.waitForURL(/failed=password/, { timeout: 30000 }),
  a.page.getByRole("button", { name: /change password/i }).click(),
]);
const pwBanner = await a.page.locator("body").innerText();
check(
  "a password failure names the password form",
  /Couldn't change your password/i.test(pwBanner),
  "not the details form, which shares this page",
);
check(
  "and does not claim the details form failed",
  !/Couldn't save your details/i.test(pwBanner),
);

/* ---- changing your name and email, which nothing could do ---------------- */

/*
 * This route exists for the same reason the password one does: the owner's
 * account was created by a bootstrap rather than by the signup form, so
 * nothing ever built the screen for editing it — and one wrong email became
 * something only a database could fix.
 *
 * The contrast with the password change above is the point of putting it
 * here. That one signs every other device out, because it is what you do when
 * you think somebody else has your password. This one must NOT: it is a
 * person updating their details, and dropping her phone's session over it
 * would be a punishment for housekeeping.
 */
const aNewEmail = `zz-moved-${Date.now()}@example.com`;
const aPassword = `${a.password}-changed`;

await a.page.goto(`${BASE}/account`, { waitUntil: "domcontentloaded" });
await a.page.locator("#name").fill("ZZ Renamed");
await a.page.locator("#email").fill(aNewEmail);
await a.page.locator("#confirm").fill("not-my-password");
await Promise.all([
  a.page.waitForURL(/failed=details/, { timeout: 30000 }),
  a.page.getByRole("button", { name: /save details/i }).click(),
]);
// Read off the PAGE, not the URL. `decodeURIComponent` leaves `+` as a plus,
// so a query-string assertion silently stopped matching the moment the params
// changed shape — and the rendered sentence is the thing that matters anyway.
check(
  "a wrong password will not move the account",
  /not your password/i.test(await a.page.locator("body").innerText()),
  a.page.url(),
);

/*
 * AND HE HAS TO BE ABLE TO SEE WHY. This is the assertion that was missing:
 * the redirect and the database row were both correct while the sentence
 * explaining the failure rendered inside the OTHER form on the page, past the
 * stylist settings, off the bottom of a 430x932 screen. "I had no clue why it
 * wasn't working. It just wasn't doing shit."
 *
 * These forms answer 303, so the browser lands at the TOP — which is where the
 * banner has to be, and what "visible" is measured against here.
 */
const banner = a.page.getByText(/Couldn't save your details/i);
check("and it says so where the page lands", await banner.isVisible().catch(() => false));
const bannerBox = await banner.boundingBox().catch(() => null);
check(
  "above the fold, not past the settings below",
  (bannerBox?.y ?? 9999) < a.page.viewportSize().height,
  `y=${Math.round(bannerBox?.y ?? -1)} of ${a.page.viewportSize().height}`,
);
check(
  "it names which form failed, since two share the page",
  /Couldn't save your details: .*not your password/i.test(await a.page.locator("body").innerText()),
);
// A rejected save must not also throw away what was typed — otherwise he
// retypes the address without having learned what was wrong, which is how
// this went round twice.
check(
  "and keeps the address he typed",
  (await a.page.locator("#email").inputValue()) === aNewEmail,
  await a.page.locator("#email").inputValue(),
);

await a.page.locator("#name").fill("ZZ Renamed");
await a.page.locator("#email").fill(aNewEmail);
await a.page.locator("#confirm").fill(aPassword);
await Promise.all([
  a.page.waitForURL(/updated=1/, { timeout: 30000 }),
  a.page.getByRole("button", { name: /save details/i }).click(),
]);
check("the right one saves it", a.page.url().includes("updated=1"), a.page.url());

const sessionsKept = await aElsewherePage.evaluate(async () => (await fetch("/api/items")).status);
check("and the other device is NOT signed out", sessionsKept === 200, `status ${sessionsKept}`);

// B must not be able to take the address A just left, or the one A now holds.
await b.page.goto(`${BASE}/account`, { waitUntil: "domcontentloaded" });
await b.page.locator("#name").fill("ZZ B");
await b.page.locator("#email").fill(aNewEmail);
await b.page.locator("#confirm").fill(b.password);
await Promise.all([
  b.page.waitForURL(/failed=details/, { timeout: 30000 }),
  b.page.getByRole("button", { name: /save details/i }).click(),
]);
check(
  "one closet cannot take another's email",
  /already uses that email/i.test(await b.page.locator("body").innerText()),
  b.page.url(),
);

// The old address is gone, and the new one is how she signs in now. Paired,
// because "the new one works" alone would pass against an app that had simply
// added an address rather than moved one.
// Through the real control. A GET to /api/signout is a 405 — it is POST-only
// on purpose, so a prefetch or a link in a message cannot sign somebody out —
// and the failed navigation then interrupted the one after it.
await aElsewherePage.goto(`${BASE}/account`, { waitUntil: "domcontentloaded" });
await aElsewherePage.getByRole("button", { name: /sign out/i }).click();
await aElsewherePage.waitForURL(/\/login/, { timeout: 20000 }).catch(() => {});
await aElsewherePage.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
await aElsewherePage.locator("#email").fill(a.email);
await aElsewherePage.locator("#password").fill(aPassword);
await aElsewherePage.getByRole("button", { name: /sign in/i }).click();
await aElsewherePage.waitForURL(/\/login/, { timeout: 20000 }).catch(() => {});
check(
  "the old address no longer signs in",
  aElsewherePage.url().includes("error"),
  aElsewherePage.url(),
);

await aElsewherePage.locator("#email").fill(aNewEmail);
await aElsewherePage.locator("#password").fill(aPassword);
await Promise.all([
  aElsewherePage.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }),
  aElsewherePage.getByRole("button", { name: /sign in/i }).click(),
]);
check("the new one does", !aElsewherePage.url().includes("/login"), aElsewherePage.url());

/* ---- signing out really ends the session --------------------------------- */

await b.page.goto(`${BASE}/account`, { waitUntil: "domcontentloaded" });
await b.page.getByRole("button", { name: /sign out/i }).click();
await b.page.waitForURL(/\/login/, { timeout: 20000 }).catch(() => {});
const afterSignOut = await b.page.evaluate(
  async (base) => (await fetch(`${base}/api/items`)).status,
  BASE,
);
check("after signing out the session is dead", afterSignOut === 401, `status ${afterSignOut}`);

await browser.close();
if (fails.length) {
  console.error(`\n${fails.length} failed: ${fails.join(", ")}`);
  process.exit(1);
}
console.log("\nall good");
