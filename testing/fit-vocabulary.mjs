/**
 * Fit is per category, and the interesting cases are the ones nobody sees.
 *
 * "anything for pants should be skinny, slim, straight, boot cut, baggy... And
 * for t-shirts... slim, normal, oversized" — Dominik, dictating the vocabulary
 * himself. Shoes, bags, jewelry, accessories and underwear get no fit control
 * at all: the form had been asking for the cut of a necklace.
 *
 * No server and no browser. This is a vocabulary and three pure functions, and
 * a test that needs an API key is a test that never runs.
 *
 * THE UI HALF IS VERIFIED BY HAND, AND THERE IS A TRAP IN IT. The fit control
 * lives inside the "More details" fold, so "no fit select on a necklace" passes
 * just as well against a fold that happens to be CLOSED — a check that cannot
 * fail, which is the thing this project guards against. Count its siblings at
 * the same time: `pattern` and `status` sit in the same fold, so fit=0 with
 * pattern=1 and status=1 is the gate working, and fit=0 with pattern=0 is a
 * measurement of nothing. Measured that way, fit disappears on exactly
 * jewelry/shoes/bag/accessory/underwear and returns on tops as
 * ["—","slim","Normal","oversized"].
 *
 * Run:
 *   npx tsx testing/fit-vocabulary.mjs
 */
import assert from "node:assert/strict";
import {
  CATEGORIES,
  CATEGORY_FITS,
  categoryHasFit,
  FITS,
  FIT_LABELS,
  fitForCategory,
  fitOptions,
} from "../src/lib/taxonomy.ts";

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

// ---------------------------------------------------------------- his words

ok("pants get the five he named, in his order", () => {
  assert.deepEqual(
    [...CATEGORY_FITS.bottom],
    ["skinny", "slim", "straight", "bootcut", "baggy"],
  );
});

ok("t-shirts get the three he named", () => {
  assert.deepEqual([...CATEGORY_FITS.top], ["slim", "regular", "oversized"]);
});

ok('"normal" is a LABEL on the stored value `regular`, not a second value', () => {
  assert.equal(FIT_LABELS.regular, "Normal");
  assert.ok(!FITS.includes("normal"), "`normal` must not be a stored value too");
  assert.ok(CATEGORY_FITS.top.includes("regular"));
});

// ------------------------------------------------- the half that is a removal

for (const category of ["shoes", "bag", "jewelry", "accessory", "underwear"]) {
  ok(`${category} has no fit at all`, () => {
    assert.equal(categoryHasFit(category), false);
    assert.deepEqual([...CATEGORY_FITS[category]], []);
  });
}

ok("and a fit the model writes on one is dropped, not stored", () => {
  assert.equal(fitForCategory("jewelry", "slim"), null);
  assert.equal(fitForCategory("shoes", "relaxed"), null);
});

ok("while a real one survives untouched", () => {
  assert.equal(fitForCategory("bottom", "bootcut"), "bootcut");
  assert.equal(fitForCategory("top", "oversized"), "oversized");
});

ok("a value outside the vocabulary is dropped rather than stored", () => {
  assert.equal(fitForCategory("bottom", "skinnyish"), null);
  assert.equal(fitForCategory("bottom", null), null);
  assert.equal(fitForCategory("bottom", undefined), null);
});

// ------------------------------------------------------- nothing is orphaned

ok("FITS only grew — all seven originals are still accepted", () => {
  for (const fit of ["slim", "tailored", "regular", "relaxed", "oversized", "cropped", "flowy"]) {
    assert.ok(FITS.includes(fit), `${fit} disappeared from FITS`);
  }
});

ok("every category resolves to a list", () => {
  for (const category of CATEGORIES) {
    assert.ok(Array.isArray(CATEGORY_FITS[category]), `${category} missing`);
  }
});

ok("every offered fit is a storable one", () => {
  for (const category of CATEGORIES) {
    for (const fit of CATEGORY_FITS[category]) {
      assert.ok(FITS.includes(fit), `${category} offers unstorable "${fit}"`);
    }
  }
});

/*
  THE ONE WITH TEETH. Narrowing a category's vocabulary must not edit garments.
  A top catalogued as "flowy" before this change opens on a form offering
  slim/normal/oversized; if its own value is not in the options the select
  matches nothing and saves back blank — a vocabulary change silently wiping a
  field she filled in.
*/
ok("a garment's CURRENT fit is always offered, even if its category dropped it", () => {
  const options = fitOptions("top", "flowy");
  assert.ok(options.includes("flowy"), "the stored value fell out of the form");
  assert.ok(options.includes("slim"), "the category's own vocabulary is still there");
});

ok("and it is not duplicated when the category does offer it", () => {
  const options = fitOptions("bottom", "bootcut");
  assert.equal(options.filter((f) => f === "bootcut").length, 1);
});

ok("an unset fit adds nothing", () => {
  assert.deepEqual([...fitOptions("top", null)], [...CATEGORY_FITS.top]);
  assert.deepEqual([...fitOptions("top", "")], [...CATEGORY_FITS.top]);
});

ok("junk in the stored value is not offered as an option", () => {
  assert.deepEqual([...fitOptions("top", "wharrgarbl")], [...CATEGORY_FITS.top]);
});

console.log(failures ? `\n${failures} failed` : "\nall good");
process.exit(failures ? 1 : 0);
