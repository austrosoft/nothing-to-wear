/**
 * Warmth is asked about where it means something, and hiding it destroys
 * nothing.
 *
 * "Jeans get warmth that doesn't make sense." Ultra/Light/Mid/Heavy/Thermal is
 * a knit-weight scale, and on denim, shoes or a handbag it reads as nonsense —
 * the fit-on-a-necklace bug one field over.
 *
 * THE ASYMMETRY WITH `fit` IS THE POINT OF THIS FILE, and it is easy to
 * "tidy up" into a bug. `fit` is nullable, so not asking stores nothing and the
 * stylist reads "unstated". `warmth` is INTEGER NOT NULL DEFAULT 3: it cannot
 * be absent. Gate the prompt as well and every pair of jeans arrives carrying a
 * 3 that `serialiseItem` hands the stylist as "midweight (moderately warm)",
 * indistinguishable from a real answer. So the FORM is gated and the vision
 * pass is not.
 *
 * Run:
 *   npx tsx testing/warmth-gate.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CATEGORIES, CATEGORY_WARMTH, categoryAsksWarmth } from "../src/lib/taxonomy.ts";

let failures = 0;
function ok(label, fn) {
  try {
    fn();
    console.log(`ok    ${label}`);
  } catch (err) {
    failures += 1;
    console.log(`FAIL  ${label}\n      ${err.message}`);
  }
}

ok("the complaint is fixed — jeans are not asked", () => {
  assert.equal(categoryAsksWarmth("bottom"), false);
});

for (const category of ["shoes", "bag", "jewelry", "swimwear", "underwear", "other"]) {
  ok(`${category} is not asked either`, () => {
    assert.equal(categoryAsksWarmth(category), false);
  });
}

ok("a sweater, a coat and a dress still are", () => {
  assert.equal(categoryAsksWarmth("top"), true);
  assert.equal(categoryAsksWarmth("outerwear"), true);
  assert.equal(categoryAsksWarmth("dress"), true);
});

ok("and so is an accessory, because a scarf IS warmth", () => {
  assert.equal(categoryAsksWarmth("accessory"), true);
});

ok("every category answers", () => {
  for (const category of CATEGORIES) {
    assert.equal(typeof CATEGORY_WARMTH[category], "boolean", `${category} missing`);
  }
});

/*
  THE TWO WITH TEETH. Both guard against the same well-meant "consistency" fix:
  making warmth behave exactly like fit. It cannot, because the column is NOT
  NULL DEFAULT 3.
*/
ok("the column is still NOT NULL DEFAULT 3 — the premise of the asymmetry", () => {
  const sql = readFileSync(new URL("../migrations/001_init.sql", import.meta.url), "utf8");
  assert.match(
    sql,
    /warmth\s+INTEGER NOT NULL DEFAULT 3/,
    "warmth became nullable — re-read categoryAsksWarmth, the gate can now cover the prompt too",
  );
});

ok("the vision prompt still asks for warmth on EVERY garment", () => {
  const tagging = readFileSync(new URL("../src/lib/ai/tagging.ts", import.meta.url), "utf8");
  assert.match(tagging, /- warmth: \$\{/, "the warmth line left the tagging prompt");
  assert.ok(
    !/CATEGORY_WARMTH|categoryAsksWarmth/.test(tagging),
    "the tagging prompt was gated by category — every ungated garment now gets a fake 3",
  );
});

ok("and the stylist still reads warmth off every garment", () => {
  const stylist = readFileSync(new URL("../src/lib/ai/stylist.ts", import.meta.url), "utf8");
  assert.match(stylist, /w\$\{item\.warmth\}/, "warmth left the catalogue line");
  assert.ok(
    !/categoryAsksWarmth/.test(stylist),
    "the catalogue line was gated — bottoms lose the signal 'it is cold outside' turns on",
  );
});

console.log(failures ? `\n${failures} failed` : "\nall good");
process.exit(failures ? 1 : 0);
