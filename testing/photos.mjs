/**
 * Managing a garment's photos after it is in the closet.
 *
 * "When I go open an existing thing. I should be able to retake pictures,
 * which causes the AI to retrigger... update pictures, you can remove
 * pictures, add new pictures, and there's a note there that says, hey, if you
 * do this, by the way, we will reprocess it, so any information might get
 * lost."
 *
 * It exists because of the add-screen selection bug: a photo could land on the
 * wrong garment, and the only way to unpick it was to delete the garment. So
 * the assertion with teeth here is that removing works and does NOT take the
 * survivor's picture with it — photos are deduped within a closet, so the same
 * shot on two garments is ONE row, and dropping it because one let go would
 * blank the other.
 *
 * THE OTHER ONE IS THE SILENT NO-OP. `applyLabel` writes only while a garment
 * is `pending`, so a re-read that forgets to move it back there spends a
 * vision call and changes nothing. That is checked without a model, by looking
 * at the state the garment is left in.
 *
 * Runs without an API key: the re-read route refuses outright when there is
 * none, which is itself the assertion — a queued read that can never run
 * leaves a garment stuck on "being read" forever.
 *
 * Run:
 *   CLOTHER_DATA_DIR=/tmp/clother-photos CLOTHER_INVITE_CODE=test-invite npx next dev -p 3100
 *   node testing/photos.mjs
 */
import { writeFile } from "node:fs/promises";
import sharp from "sharp";
import { chromium } from "playwright";
import { signIn } from "./session.mjs";

const BASE = "http://localhost:3100";
const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
const fails = [];
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};

async function garment(path, hex) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1100">
    <rect width="900" height="1100" fill="#efece6"/>
    <rect x="200" y="200" width="500" height="700" fill="${hex}"/>
  </svg>`;
  await writeFile(path, await sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer());
  return path;
}

const browser = await chromium.launch({ executablePath: EXE });
const ctx = await browser.newContext({ viewport: { width: 430, height: 932 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));

await signIn(page, BASE, "photos");

const api = (path, init) =>
  page.evaluate(
    async ([p, i]) => {
      const r = await fetch(p, i);
      return { status: r.status, body: await r.json().catch(() => null) };
    },
    [path, init],
  );

const json = (path, method, body) =>
  api(path, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });

/* ---------------------------------------------------------------- *
 * A garment with three photos, one of which is shared
 * ---------------------------------------------------------------- */

async function upload(path) {
  // Re-injected every time. A navigation throws the input away, and the keyed
  // branch navigates — the first version of this failed 30 seconds later on a
  // selector that had been correct when it was written.
  await page.evaluate(() => {
    if (document.querySelector("#photo-fixture")) return;
    const input = document.createElement("input");
    input.type = "file";
    input.id = "photo-fixture";
    document.body.append(input);
  });
  await page.setInputFiles("#photo-fixture", path);
  return page.evaluate(async () => {
    const input = document.querySelector("#photo-fixture");
    const form = new FormData();
    form.append("files", input.files[0]);
    const r = await fetch("/api/images", { method: "POST", body: form });
    return (await r.json()).data[0].id;
  });
}

await page.goto(`${BASE}/closet`, { waitUntil: "domcontentloaded" });
await page.evaluate(() => {
  const input = document.createElement("input");
  input.type = "file";
  input.id = "photo-fixture";
  document.body.append(input);
});

const front = await upload(await garment("/tmp/ph-front.jpg", "#2f4fa8"));
const back = await upload(await garment("/tmp/ph-back.jpg", "#a82f4f"));
const shared = await upload(await garment("/tmp/ph-shared.jpg", "#2fa84f"));
check("three photos stored", Boolean(front && back && shared));

const made = await json("/api/items", "POST", { name: "ZZ Photo tee", category: "top" });
const itemId = made.body?.data?.id;
const other = await json("/api/items", "POST", { name: "ZZ Other tee", category: "top" });
const otherId = other.body?.data?.id;
check("two garments seeded", Boolean(itemId && otherId));

for (const imageId of [front, back, shared]) {
  await json(`/api/items/${itemId}/photos`, "POST", { imageId });
}
// The same photo on a second garment. Content-addressed and deduped within a
// closet, so this is one image row referenced twice.
await json(`/api/items/${otherId}/photos`, "POST", { imageId: shared });

/* ---------------------------------------------------------------- *
 * Removing
 * ---------------------------------------------------------------- */

const removedShared = await json(`/api/items/${itemId}/photos`, "DELETE", { imageId: shared });
check("a photo can be taken off a garment", removedShared.body?.data?.photos === 2, `status ${removedShared.status}`);

// THE assertion. Deleting the image row here would blank the other garment.
const stillThere = await api(`/api/images/${shared}?v=thumb`);
check(
  "and the garment still using it keeps its picture",
  stillThere.status === 200,
  `status ${stillThere.status}`,
);

const bogus = await json(`/api/items/${itemId}/photos`, "DELETE", { imageId: shared });
check("removing it twice is a 404, not a 500", bogus.status === 404, `status ${bogus.status}`);

// Removing the FRONT promotes the next one rather than leaving a hole.
const removedFront = await json(`/api/items/${itemId}/photos`, "DELETE", { imageId: front });
check("the front photo can go too", removedFront.body?.data?.photos === 1, `status ${removedFront.status}`);
const itemNow = await api(`/api/items/${itemId}`);
check(
  "and the next one becomes the front",
  itemNow.body?.data?.primaryImageId === back,
  itemNow.body?.data?.primaryImageId ?? "none",
);

// The last one stays. A garment with no photo has nothing to show and nothing
// to re-read, and "remove" must not quietly mean "delete the piece".
const last = await json(`/api/items/${itemId}/photos`, "DELETE", { imageId: back });
check("the last photo cannot be removed", last.status === 409, `status ${last.status}`);
check(
  "and it says what to do instead",
  /delete the piece/i.test(last.body?.error ?? ""),
  last.body?.error ?? "",
);
const survives = await api(`/api/items/${itemId}`);
check("the garment still has its photo", survives.body?.data?.imageIds?.length === 1);

/* ---------------------------------------------------------------- *
 * Reading again
 * ---------------------------------------------------------------- */

/*
 * THE BRANCH IS DECIDED BY THE SERVER, not by a flag in here — the route's own
 * 503 is how this file finds out whether there is a key, which is also the
 * first assertion either way.
 *
 * RUN IT BOTH WAYS. Without a key it proves the refusal is clean; with one it
 * proves the part that is otherwise a silent no-op. It cannot do both in one
 * run because `next dev` will not start a second server against the same
 * .next directory, so the keyed pass is its own run:
 *
 *   CLOTHER_DATA_DIR=/tmp/clother-photos-keyed CLOTHER_INVITE_CODE=test-invite \
 *     ANTHROPIC_API_KEY=anything npx next dev -p 3100
 */
// She named it and confirmed it. This is the case the warning has to be
// specific about, and the only case a re-read takes something from.
await json(`/api/items/${itemId}`, "PATCH", { name: "Mum's cardigan" });
const before = (await api(`/api/items/${itemId}`)).body?.data;
const endorsed = before?.reviewedVia;
check("editing a garment endorses its labels", endorsed === "edited", endorsed ?? "none");

const reread = await json(`/api/items/${itemId}/reread`, "POST");
const keyed = reread.status !== 503;
console.log(`      (${keyed ? "with" : "without"} an API key)`);

if (!keyed) {
  // A queued read that can never run leaves a garment stuck on "being read",
  // which is the failure the capture loop exists to prevent. Refusing outright
  // is the right answer — and it must change nothing on the way out.
  check("without a key the re-read refuses rather than hanging", reread.status === 503);
  const untouched = (await api(`/api/items/${itemId}`)).body?.data;
  check(
    "and leaves the garment exactly as it was",
    untouched?.labelState === before?.labelState && untouched?.reviewedVia === "edited",
    `${before?.labelState} -> ${untouched?.labelState}, via ${untouched?.reviewedVia}`,
  );
} else {
  check("a keyed re-read is accepted", reread.body?.ok === true, `status ${reread.status}`);
  const after = (await api(`/api/items/${itemId}`)).body?.data;

  /*
   * THE ASSERTION THIS BRANCH EXISTS FOR. `applyLabel` writes only while a
   * garment is `pending` — the guard that stops a slow model overwriting
   * somebody who gave up waiting and typed the name herself. A re-read that
   * forgets to move the garment back there spends a vision call and changes
   * nothing: silent, paid for, and invisible in every other test.
   */
  check(
    "it puts the garment back in the queue, so the answer can land",
    after?.reviewedAt === null && after?.reviewedVia === null,
    `via=${after?.reviewedVia} at=${after?.reviewedAt}`,
  );
  // Said out loud because it contradicts the upgrade-only rule everywhere
  // else: the labels really are AI-written again, so nobody has read THESE.
  check(
    "which is the one place reviewed_via moves DOWN the ladder",
    endorsed === "edited" && after?.reviewedVia === null,
  );

  await page.goto(`${BASE}/closet/${itemId}`, { waitUntil: "domcontentloaded" });
  // Tap until the panel is actually open. A single click can land before React
  // has attached the handler, and the assertion then measures hydration.
  let panel = false;
  for (let i = 0; i < 10 && !panel; i++) {
    await page.getByRole("button", { name: /read again/i }).first().click();
    panel = await page
      .getByRole("button", { name: /keep what I have/i })
      .waitFor({ state: "visible", timeout: 2000 })
      .then(() => true)
      .catch(() => false);
  }
  check("the warning opens before anything is spent", panel);

  const warning = await page.locator("body").innerText();
  check(
    "and says it goes back on the list to check",
    /list to check/i.test(warning),
    "the warning is specific, not a shrug people click through",
  );
  // Re-read once already, so nobody has endorsed these labels now — the copy
  // must not claim she named something she has not seen.
  check(
    "it does not claim an endorsement that is no longer there",
    !/replaces what you wrote/i.test(warning),
    "reviewed_via reset, so the quiet line is the correct one",
  );
}

const missing = await json(`/api/items/does-not-exist/reread`, "POST");
check("an unknown garment is refused", missing.status === 503 || missing.status === 404, `status ${missing.status}`);

/* ---------------------------------------------------------------- *
 * The screen
 * ---------------------------------------------------------------- */

/*
 * A FRESH photo, not `front` again. Removing it was the only use of that image
 * row, so the row was deleted — re-attaching the dead id is correctly a 404,
 * and the first version of this test did exactly that and then blamed the
 * screen for showing one photo. That refusal is the delete-when-unused rule
 * working; the test was wrong.
 */
const extra = await upload(await garment("/tmp/ph-extra.jpg", "#4f2fa8"));
const reattached = await json(`/api/items/${itemId}/photos`, "POST", { imageId: extra });
check("a new photo can be added to a garment in the closet", reattached.body?.ok === true, `status ${reattached.status}`);

const deadId = await json(`/api/items/${itemId}/photos`, "POST", { imageId: front });
check(
  "a photo removed from everywhere is really gone",
  deadId.status === 404,
  `status ${deadId.status}`,
);

await page.goto(`${BASE}/closet/${itemId}`, { waitUntil: "domcontentloaded" });
await page.getByRole("button", { name: /add a photo/i }).waitFor({ timeout: 20000 });

const removes = await page.getByRole("button", { name: "Remove", exact: true }).count();
check("every photo offers Remove while there is more than one", removes === 2, `${removes} controls`);

const box = await page.getByRole("button", { name: "Remove", exact: true }).first().boundingBox();
check("Remove is a real tap target", (box?.height ?? 0) >= 44, `${Math.round(box?.height ?? 0)}px`);

check(
  "adding a photo is offered on the garment itself",
  await page.getByRole("button", { name: /add a photo/i }).isVisible().catch(() => false),
);
// No key in this run, so the re-read control is correctly absent: offering a
// button that can only 503 is worse than not offering it.
check(
  keyed
    ? "Read again is offered when there is a model to read with"
    : "Read again is hidden when there is no model to read with",
  (await page.getByRole("button", { name: /read again/i }).count()) === (keyed ? 1 : 0),
  "offering a button that can only 503 is worse than not offering it",
);

check("no uncaught page errors", errors.length === 0, errors.join(" | "));

console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join(", ")}` : "\nall good");
await browser.close();
process.exit(fails.length ? 1 : 0);
