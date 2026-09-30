/**
 * item-notes-01: "My notes" is on the garment screen, and the stylist reads it.
 *
 * Dominik: "notes here are hidden ... add 'my notes' where user can add any
 * details ... 'this is a very expensive piece only for unique cases'". The
 * field existed, sat at the bottom of "More details", and reached neither
 * stylist, so it influenced nothing: the `style_for` trap. Both halves are
 * asserted here, because fixing the screen without the prompt (or the reverse)
 * rebuilds the same trap.
 *
 * The teeth are the negative controls: an EMPTY note must add nothing to the
 * line, and the fold must no longer hold the control. A check that only looks
 * for the note passes against a line that prints `her note: ""` on every
 * garment in the closet.
 *
 * Run (the browser half needs a dev server):
 *   CLOTHER_DATA_DIR=/tmp/clother-notes CLOTHER_INVITE_CODE=test-invite npx next dev -p 3100
 *   npx tsx testing/item-notes.mts
 */
import { readFileSync, rmSync } from "node:fs";
// Not a dependency of the app: `next build` type-checks this file inside the
// production image, where playwright is not installed. A specifier held in a
// variable is not resolved at type-check time; the other .mts tests have no
// browser half, so this is the only one that needs it.
const PLAYWRIGHT = "playwright";
const { chromium } = await import(PLAYWRIGHT);
import { signIn } from "./session.mjs";

const DIR = "/tmp/clother-item-notes-unit";
rmSync(DIR, { recursive: true, force: true });
process.env.CLOTHER_DATA_DIR = DIR;

const { serialiseItem } = await import("@/lib/ai/stylist");

const BASE = "http://localhost:3100";
const EXE = "/opt/pw-browsers/chromium-1194/chrome-linux/chrome";
let failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed++;
};

/* ---------------------------------------------------------------- *
 * The catalogue line: the real serialiseItem
 * ---------------------------------------------------------------- */

type Item = Parameters<typeof serialiseItem>[0];
const garment = (notes: string | null) =>
  ({
    id: "g1",
    name: "Black silk slip dress",
    category: "dress",
    fit: null,
    colors: [{ name: "black", hex: "#000000" }],
    formality: 4,
    warmth: 1,
    seasons: ["summer"],
    styleDescription: "Liquid silk that reads evening on its own.",
    notes,
  }) as unknown as Item;

const withNote = serialiseItem(garment("Expensive, save it for special occasions."), 260);
check(
  "her note reaches the catalogue line, labelled as hers",
  withNote.includes('her note: "Expensive, save it for special occasions."'),
  withNote,
);
check("and it comes after the description", withNote.indexOf("her note") > withNote.indexOf("Liquid silk"));

const without = serialiseItem(garment(null), 260);
check("no note adds nothing (negative control)", !/her note/.test(without), without);
check("a blank note adds nothing either", !/her note/.test(serialiseItem(garment("   \n "), 260)));
check(
  "and a garment without a note reads exactly as before",
  without === withNote.slice(0, withNote.indexOf(" | her note")),
);

const quoted = serialiseItem(garment('Only for "the" gala. Never to work.'), 260);
check("a quote she typed cannot end the field early", quoted.includes('her note: "Only for \\"the\\" gala. Never to work."'), quoted);

const long = "Only for weddings and the opera. ".repeat(8) + "Dry clean only and never in the rain at all.";
const clipped = serialiseItem(garment(long), 120);
const noteText = clipped.slice(clipped.indexOf("her note: ") + 10);
check("a long note is clipped by the allowance", noteText.length < long.length + 2, `${noteText.length} chars`);
check("at a sentence boundary, never half a sentence", /\.["]$/.test(noteText), noteText);

/* ---------------------------------------------------------------- *
 * Both stylists: the same line, and a rule that says what it means
 * ---------------------------------------------------------------- */

const classic = readFileSync("src/lib/ai/stylist.ts", "utf8");
const alpha = readFileSync("src/lib/ai/stylist-alpha.ts", "utf8");
check("the alpha builds its catalogue from the same serialiseItem", /\.map\(\(i\) => serialiseItem\(i, chars\)\)/.test(alpha));
check("the classic one does too", /\.map\(\(item\) => serialiseItem\(item, descriptionChars\)\)/.test(classic));
const RULE = /her notes on a garment are her rules for when to wear it[^.]*outrank your own reading of the garment/i;
check("the classic system prompt ranks her note above its own reading", RULE.test(classic));
check("the alpha system prompt does too", RULE.test(alpha));

/* ---------------------------------------------------------------- *
 * The screen
 * ---------------------------------------------------------------- */

const browser = await chromium.launch({ executablePath: EXE });
const ctx = await browser.newContext({ viewport: { width: 430, height: 932 } });
const page = await ctx.newPage();
await signIn(page, BASE, "notes");

const api = async (path: string, data: unknown, method = "POST") => {
  const res = await page.request.fetch(`${BASE}${path}`, { method, data });
  return (await res.json()).data;
};
const id = (await api("/api/items", { name: "Silk slip", category: "dress" })).id as string;

await page.goto(`${BASE}/closet/${id}`);
const notes = page.locator('[data-field="my-notes"]');
await notes.waitFor({ timeout: 60000 });
check("My notes is on the garment screen without opening anything", await notes.isVisible());
const label = (await page.locator(`label[for="${await notes.getAttribute("id")}"]`).innerText()).toLowerCase();
check("it is labelled My notes, and says the stylist reads it", /my notes/.test(label) && /stylist reads this/.test(label), label);
check("empty, it is a quiet row showing one example", /^e\.g\. /.test((await notes.innerText()).trim()), (await notes.innerText()).trim());

const [notesTop, styleTop] = await Promise.all([
  notes.evaluate((e: Element) => e.getBoundingClientRect().top),
  page.locator('[data-field="how-it-styles"]').evaluate((e: Element) => e.getBoundingClientRect().top),
]);
check("it sits directly above How it styles", notesTop < styleTop);

await page.getByRole("button", { name: "More details" }).click();
await page.getByRole("button", { name: "Fewer details" }).waitFor();
// The fold is OPEN here, so zero notes controls inside it is a measurement,
// not a closed fold passing by default: Status is in the same fold.
check("the fold is really open (Status is in it)", await page.getByText("Status", { exact: true }).isVisible());
check("and the fold no longer holds a notes control", (await page.locator('[data-field="notes"], [data-field="my-notes"]').count()) === 1);

// Back accepts into the form; Save commits; the stylist's field is the column.
await notes.click();
await page.locator("[data-text-editor] textarea").fill("Only for weddings.");
await page.goBack();
// Back is a popstate: the note lands in the form a beat later. Saving before
// the ROW shows it saves the old value and the late note un-marks "Saved".
await page.locator('[data-field="my-notes"]', { hasText: "Only for weddings." }).waitFor();
// A tap in the same beat as the popstate can be swallowed by the re-render
// it causes. Saving is idempotent, so retry the TAP until the button says it
// saved, rather than guessing at a settle time with a fixed wait.
for (let tries = 0; tries < 10; tries++) {
  await page.getByRole("button", { name: "Save changes" }).click({ timeout: 5000 }).catch(() => {});
  if (await page.getByRole("button", { name: "Saved ✓" }).waitFor({ timeout: 2000 }).then(() => true, () => false)) break;
}
const saved = await api(`/api/items/${id}`, undefined, "GET");
check("what she types is saved to the same column the stylist reads", saved?.notes === "Only for weddings.", JSON.stringify(saved?.notes));

await browser.close();
console.log(failed ? `\n${failed} failed` : "\nall good");
process.exit(failed ? 1 : 0);
