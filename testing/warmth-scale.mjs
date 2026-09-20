/**
 * One warmth scale, and it does not change axis halfway up.
 *
 * There were TWO label sets for this one field, both on screen at once: the
 * buttons read Airy/Light/Mid/Warm/Heavy from a list hand-written in
 * `ItemForm`, the hint underneath read Very light/Light/Medium/Warm/Very warm
 * from `taxonomy.ts`. Nobody kept them in sync because nothing could.
 *
 * And both changed axis at step 4 — Airy, Light, Mid and Very light, Light,
 * Medium are WEIGHT; "Warm" and "Very warm" are TEMPERATURE. That is the defect
 * underneath the duplication, and it is why neither set read cleanly.
 *
 * THE PROMPT GLOSS IS THE ASSERTION WITH TEETH. These labels are not
 * display-only: they are the vocabulary in the stylist's catalogue line and in
 * both system prompts. "Temperature requests sort on the warmth numbers" is a
 * measured fix — the stylist once picked a w2 tee over a w3 sweatshirt for
 * "warm, it is cold outside". A scale whose five words are all weight terms
 * takes the model's handle on temperature away, so the gloss carries it.
 *
 * Run:
 *   npx tsx testing/warmth-scale.mjs
 */
import assert from "node:assert/strict";
import {
  WARMTH_LABELS,
  WARMTH_SCALE,
  WARMTH_STEPS,
  warmthForPrompt,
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

ok("there is exactly one table and both renderings come off it", () => {
  assert.equal(WARMTH_SCALE.length, 5);
  assert.deepEqual(WARMTH_LABELS, {
    1: "Ultralight",
    2: "Lightweight",
    3: "Midweight",
    4: "Heavyweight",
    5: "Thermal",
  });
  assert.deepEqual(WARMTH_STEPS, WARMTH_SCALE.map((s) => s.short));
  assert.deepEqual(
    Object.values(WARMTH_LABELS),
    WARMTH_SCALE.map((s) => s.label),
  );
});

ok("the five stored integers all resolve", () => {
  for (const n of [1, 2, 3, 4, 5]) {
    assert.ok(WARMTH_LABELS[n], `w${n} has no label`);
    assert.ok(WARMTH_STEPS[n - 1], `w${n} has no short form`);
    assert.ok(!warmthForPrompt(n).includes("?"), `w${n} has no gloss`);
  }
});

ok("stored values are untouched — this is labelling, not a migration", () => {
  // Five steps, 1-5, in order. Anything else means a stored warmth moved.
  assert.equal(WARMTH_SCALE.length, 5);
  assert.equal(WARMTH_LABELS[1], WARMTH_SCALE[0].label);
  assert.equal(WARMTH_LABELS[5], WARMTH_SCALE[4].label);
});

/*
  THE ONE WITH TEETH. The stylist has to be able to answer "warm, it is cold
  outside", and it does that off these words.
*/
ok("every step's gloss keeps a temperature term for the model", () => {
  for (const n of [1, 2, 3, 4, 5]) {
    const gloss = warmthForPrompt(n);
    assert.ok(
      /warm|cold|hot/.test(gloss),
      `w${n} "${gloss}" gives the model nothing to match a temperature request on`,
    );
  }
});

ok("and the gloss is ordered, so w5 is not milder than w1", () => {
  assert.match(warmthForPrompt(1), /barely/);
  assert.match(warmthForPrompt(5), /very warm/);
});

ok("the human-facing words are weight, all the way up — no axis change", () => {
  const TEMPERATURE = /\b(warm|cool|cold|hot)\b/i;
  for (const step of WARMTH_SCALE) {
    assert.ok(
      !TEMPERATURE.test(step.label),
      `"${step.label}" is a temperature word in a weight scale — the old bug`,
    );
    assert.ok(
      !TEMPERATURE.test(step.short),
      `"${step.short}" is a temperature word in a weight scale — the old bug`,
    );
  }
});

/*
  The picker is five buttons across 430px inside a p-1 rail with gap-1, at
  12px. That is about 80px of button and ~78px of usable width each. A label
  that cannot fit wraps or clips, and a clipped label is the abbreviation
  problem wearing a different hat.
*/
ok("every short form fits a fifth of a 430px picker", () => {
  // 12px medium system font averages ~6.6px a character; 78px usable.
  const MAX_CHARS = 11;
  for (const step of WARMTH_SCALE) {
    assert.ok(
      step.short.length <= MAX_CHARS,
      `"${step.short}" is ${step.short.length} chars — measure it on the phone`,
    );
  }
});

ok("a short form is never longer than the word it shortens", () => {
  for (const step of WARMTH_SCALE) {
    assert.ok(step.short.length <= step.label.length, `"${step.short}" vs "${step.label}"`);
  }
});

console.log(failures ? `\n${failures} failed` : "\nall good");
process.exit(failures ? 1 : 0);
