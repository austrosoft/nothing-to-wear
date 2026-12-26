/**
 * Archiving a saved outfit: put away, never deleted, and always findable.
 *
 * Dominik: "there's no way to delete a saved outfit... The delete shouldn't be
 * a permanent delete, but maybe into like an archive of past outfits. You can
 * always go to the archive and bring it back."
 *
 * What is under test, and why each has teeth:
 *
 * 1. ARCHIVE HIDES IT — from /outfits and from GET /api/outfits — and the
 *    archive list shows it. Both halves: a hide with no way back is a delete.
 * 2. BRINGING IT BACK LOSES NOTHING. Its wearing and that wearing's note are
 *    still on its page afterwards, and the counter still says 1. A test that
 *    only checked the list would pass against an "archive" that dropped the
 *    wear rows.
 * 3. ANOTHER CLOSET CANNOT DO EITHER, and every "B cannot" is paired with an
 *    "A can" (isolation.mjs's rule): B's archive and B's restore are 404s AND
 *    A's outfit is unchanged afterwards. Also B's plain rename, because
 *    `updateOutfit` used to write BEFORE the scoped re-read 404'd.
 * 4. ON SCREEN, INSIDE 430x932: the Archive action, the Undo line after it,
 *    the way into the archive, and Bring back. A control below the fold is a
 *    control she does not have.
 *
 * No API key needed — nothing here calls the model.
 *
 * Run:
 *   CLOTHER_DATA_DIR=/tmp/clother-archive CLOTHER_INVITE_CODE=test-invite npx next dev -p 3700
 *   BASE=http://localhost:3700 node testing/outfit-archive.mjs
 *   SHOTS=/some/dir …   also writes light and dark screenshots of each step
 */
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { signIn } from "./session.mjs";

const BASE = process.env.BASE ?? "http://localhost:3700";
const SHOTS = process.env.SHOTS;
const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const fails = [];
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const browser = await chromium.launch({ executablePath: EXE });

async function account(label) {
  const ctx = await browser.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await signIn(page, BASE, label);
  const api = (path, init) =>
    page.evaluate(
      async ([p, i]) => {
        const r = await fetch(p, i);
        return { status: r.status, body: await r.json().catch(() => null) };
      },
      [path, init],
    );
  const send = (method) => (path, body) =>
    api(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { ctx, page, api, post: send("POST"), patch: send("PATCH") };
}

/** Both themes of whatever is on screen now. Waits out the colour transition. */
async function shoot(page, name) {
  if (!SHOTS) return;
  for (const scheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${SHOTS}/${name}-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

/** Visible, and entirely inside the 430x932 viewport without scrolling. */
async function onScreen(locator) {
  try {
    await locator.first().waitFor({ state: "visible", timeout: 15000 });
  } catch {
    return false;
  }
  const box = await locator.first().boundingBox();
  return Boolean(box && box.y >= 0 && box.y + box.height <= 932 && box.x >= 0 && box.x + box.width <= 430);
}

/* ---------------------------------------------------------------- *
 * A's closet: two outfits, one of them worn with a note
 * ---------------------------------------------------------------- */

const A = await account("archive-a");
// The classic list; the new one (on by default since 031) is outfits-beta.mjs's.
await A.post("/api/outfits-beta", { on: false });
const ids = [];
for (const [name, category] of [
  ["Camel coat", "outerwear"],
  ["Ecru knit", "top"],
  ["Black trousers", "bottom"],
]) {
  ids.push((await A.post("/api/items", { name, category })).body?.data?.id);
}
check("seeded three garments", ids.every(Boolean));

const made = await A.post("/api/outfits", {
  name: "Harbour Walk",
  pieces: [
    { itemId: ids[0], slot: "outerwear" },
    { itemId: ids[1], slot: "top" },
    { itemId: ids[2], slot: "bottom" },
  ],
});
const outfitId = made.body?.data?.id;
const other = await A.post("/api/outfits", {
  name: "Gallery Evening",
  pieces: [
    { itemId: ids[1], slot: "top" },
    { itemId: ids[2], slot: "bottom" },
  ],
});
const otherId = other.body?.data?.id;
check("seeded two outfits", Boolean(outfitId && otherId));

// Not a string any screen's chrome contains, so finding it means the row.
const NOTE = "cuffs caught on the bag strap";
const worn = await A.patch(`/api/outfits/${outfitId}`, { worn: true, wornOn: "2026-09-21", wearNote: NOTE });
check("logged a wearing with a note", worn.body?.data?.wearCount === 1, `status ${worn.status}`);

/* ---------------------------------------------------------------- *
 * The Archive action, on screen
 * ---------------------------------------------------------------- */

await A.page.goto(`${BASE}/outfits/${outfitId}`, { waitUntil: "networkidle" });
const archiveButton = A.page.getByTestId("archive-outfit");
// outfit-actions-02: Put away is a row at the foot of the page, so scroll to it.
await archiveButton.scrollIntoViewIfNeeded().catch(() => {});
check("the outfit page shows Archive inside 430x932", await onScreen(archiveButton));
await shoot(A.page, "1-outfit-archive-action");

// Tap until the server hears it: a click can land before hydration.
let heard = false;
for (let i = 0; i < 10 && !heard; i++) {
  const response = A.page.waitForResponse(
    (r) => r.url().includes(`/api/outfits/${outfitId}`) && r.request().method() === "PATCH",
    { timeout: 3000 },
  );
  await archiveButton.click();
  heard = await response.then(() => true).catch(() => false);
}
check("tapping Archive sends it", heard);

await A.page.waitForURL((u) => u.pathname === "/outfits", { timeout: 15000 }).catch(() => {});
const undoLine = A.page.getByTestId("archive-undo");
check("it lands on /outfits with an Undo line inside 430x932", await onScreen(undoLine));
check("the Undo line names the look", (await undoLine.innerText().catch(() => "")).includes("Harbour Walk"));
check(
  "the archived look's card is gone from the list",
  (await A.page.locator(`a[href="/outfits/${outfitId}"]`).count()) === 0,
);
check(
  "the other look is still in the list",
  (await A.page.locator(`a[href="/outfits/${otherId}"]`).count()) === 1,
);
await shoot(A.page, "2-after-archive-undo");

// Undo puts it straight back.
await undoLine.getByRole("button", { name: "Undo" }).click();
let back = false;
for (let i = 0; i < 30 && !back; i++) {
  back = (await A.page.locator(`a[href="/outfits/${outfitId}"]`).count()) === 1;
  if (!back) await A.page.waitForTimeout(300);
}
check("Undo brings the card back", back);
check("Undo cleared archived_at", (await A.api(`/api/outfits/${outfitId}`)).body?.data?.archivedAt === null);

// Archive again, this time leaving it archived.
const again = await A.patch(`/api/outfits/${outfitId}`, { archived: true });
check("archiving through the PATCH route works", typeof again.body?.data?.archivedAt === "number", `status ${again.status}`);

/* ---------------------------------------------------------------- *
 * Hidden from the lists, present in the archive
 * ---------------------------------------------------------------- */

const listed = (await A.api("/api/outfits")).body?.data?.outfits ?? [];
check("GET /api/outfits no longer lists it", !listed.some((o) => o.id === outfitId) && listed.some((o) => o.id === otherId));
const archivedList = (await A.api("/api/outfits?archived=1")).body?.data?.outfits ?? [];
check("GET /api/outfits?archived=1 lists it, and only it", archivedList.length === 1 && archivedList[0].id === outfitId);

await A.page.goto(`${BASE}/outfits`, { waitUntil: "networkidle" });
const header = A.page.locator("header").first();
check("the /outfits header says 1 put away", (await header.innerText()).includes("1 put away"));
check(
  "the header links to the archive, inside 430x932",
  await onScreen(A.page.locator('header a[href="/outfits/archive"]')),
);
check("the end-of-list entry is there too", (await A.page.getByTestId("archive-entry").count()) === 1);
await shoot(A.page, "3-outfits-archive-entry");

await A.page.goto(`${BASE}/outfits/archive`, { waitUntil: "networkidle" });
const row = A.page.locator("li", { hasText: "Harbour Walk" });
check("the archive lists the look", (await row.count()) === 1);
check("Bring back is inside 430x932", await onScreen(row.getByTestId("bring-back")));
await shoot(A.page, "4-archive-list");

// Its own page says so, and nothing was lost.
await A.page.goto(`${BASE}/outfits/${outfitId}`, { waitUntil: "networkidle" });
check("an archived look's page says it is archived", await onScreen(A.page.getByTestId("archived-banner")));
check("an archived look's page has no Archive action", (await A.page.getByTestId("archive-outfit").count()) === 0);
check("its wear note is still on its page while archived", (await A.page.locator("body").innerText()).includes(NOTE));
await shoot(A.page, "5-archived-outfit-page");

/* ---------------------------------------------------------------- *
 * Another closet cannot touch it — each paired with A still can
 * ---------------------------------------------------------------- */

const B = await account("archive-b");
const bRestore = await B.patch(`/api/outfits/${outfitId}`, { archived: false });
check("B cannot bring back A's outfit (404)", bRestore.status === 404, `status ${bRestore.status}`);
check(
  "…and A's outfit is still archived",
  typeof (await A.api(`/api/outfits/${outfitId}`)).body?.data?.archivedAt === "number",
);

const bArchive = await B.patch(`/api/outfits/${otherId}`, { archived: true });
check("B cannot archive A's outfit (404)", bArchive.status === 404, `status ${bArchive.status}`);
check("…and A's other outfit is still in use", (await A.api(`/api/outfits/${otherId}`)).body?.data?.archivedAt === null);

const bRename = await B.patch(`/api/outfits/${otherId}`, { name: "Taken" });
check("B cannot rename A's outfit (404)", bRename.status === 404, `status ${bRename.status}`);
check(
  "…and the name was not written anyway",
  (await A.api(`/api/outfits/${otherId}`)).body?.data?.name === "Gallery Evening",
);
check(
  "B's archive list does not contain A's outfit",
  ((await B.api("/api/outfits?archived=1")).body?.data?.outfits ?? []).length === 0,
);
await B.page.goto(`${BASE}/outfits/archive`, { waitUntil: "networkidle" });
check("B's archive screen does not show it", !(await B.page.locator("body").innerText()).includes("Harbour Walk"));

/* ---------------------------------------------------------------- *
 * Bring back, from the archive screen, with wears intact
 * ---------------------------------------------------------------- */

await A.page.goto(`${BASE}/outfits/archive`, { waitUntil: "networkidle" });
let restored = false;
for (let i = 0; i < 10 && !restored; i++) {
  const response = A.page.waitForResponse(
    (r) => r.url().includes(`/api/outfits/${outfitId}`) && r.request().method() === "PATCH",
    { timeout: 3000 },
  );
  await A.page.locator("li", { hasText: "Harbour Walk" }).getByTestId("bring-back").click();
  restored = await response.then((r) => r.ok()).catch(() => false);
}
check("tapping Bring back sends it", restored);
check("the archive screen says it is back", await onScreen(A.page.getByTestId("restored-line")));

const after = (await A.api(`/api/outfits/${outfitId}`)).body?.data;
check("brought back: archived_at is cleared", after?.archivedAt === null);
check("brought back: the counter still says 1", after?.wearCount === 1, `wearCount ${after?.wearCount}`);
check(
  "brought back: it is in GET /api/outfits again",
  ((await A.api("/api/outfits")).body?.data?.outfits ?? []).some((o) => o.id === outfitId),
);

await A.page.goto(`${BASE}/outfits/${outfitId}`, { waitUntil: "networkidle" });
const body = await A.page.locator("body").innerText();
check("brought back: its wear note is still on its page", body.includes(NOTE));
check("brought back: no archived banner", (await A.page.getByTestId("archived-banner").count()) === 0);
check("brought back: Archive is offered again", (await A.page.getByTestId("archive-outfit").count()) === 1);

await A.page.goto(`${BASE}/outfits`, { waitUntil: "networkidle" });
check(
  "with nothing archived, the header has no archive link",
  (await A.page.locator('header a[href="/outfits/archive"]').count()) === 0,
);

await browser.close();

console.log(fails.length ? `\n${fails.length} FAILED` : "\nall passed");
process.exit(fails.length ? 1 : 0);
