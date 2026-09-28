/**
 * A labelling failure is recorded, said out loud, and findable.
 *
 * On 28 Sept the Anthropic credits ran out mid-session. For fourteen minutes
 * every call failed, twenty-one garments were photographed, and production
 * logged NOT ONE LINE about it — the window had to be reconstructed from the
 * absence of `[items] label` between two timestamps.
 *
 * Worse than the silence: the garments were filed as `done` with
 * `ai_generated = 1`. `/api/capture` set that flag optimistically at creation,
 * and `markLabelFailed` reads `ai_generated = 1` as "a model has already named
 * this piece", so it downgraded a FIRST-read failure to `done` instead of
 * `failed`. They sat in the review deck called "New piece", looking labelled.
 *
 * No server, no API key, no browser: this is a state machine and two pure
 * conditions, and a test that needs a key is a test that never runs.
 *
 * Run:
 *   npx tsx testing/label-failure.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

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

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const capture = read("src/app/api/capture/route.ts");
const queue = read("src/lib/ai/analysis-queue.ts");
const repo = read("src/lib/items/repo.ts");
const relabel = read("scripts/relabel.ts");

/*
  THE ROOT CAUSE. `markLabelFailed` branches on `ai_generated`, on the stated
  premise that a 1 means a model has SUCCEEDED at least once. Anything that sets
  the flag before a model has written breaks that, and the breakage is silent:
  a failed read is filed as a success.
*/
ok("capture never claims AI authorship before a model has written", () => {
  assert.ok(
    !/aiGenerated:\s*willLabel\s*\?\s*1/.test(capture),
    "capture sets ai_generated=1 optimistically — a failed first read will be filed as `done`",
  );
  assert.match(capture, /aiGenerated:\s*0/, "capture should create with ai_generated = 0");
});

ok("and only applyLabel sets it, which is what makes the flag mean anything", () => {
  const setters = repo.match(/aiGenerated:\s*1/g) ?? [];
  assert.ok(setters.length >= 1, "applyLabel must still set ai_generated = 1 on success");
});

ok("markLabelFailed still guards on the row being pending", () => {
  const fn = repo.slice(repo.indexOf("export async function markLabelFailed"));
  assert.match(
    fn.slice(0, 900),
    /labelState,\s*"pending"/,
    "a slow failure could overwrite a name she typed herself",
  );
});

/*
  THE SILENCE. This is the one place that knows a paid call failed.
*/
ok("a failed read is logged, with the account and the reason", () => {
  assert.match(queue, /\[label\] failed/, "nothing writes down that labelling failed");
  assert.match(queue, /account=\$\{options\.accountId\}/);
  assert.ok(
    /console\.error\([\s\S]{0,400}\[label\] failed/.test(queue),
    "it must go to stderr — this is an error, not chatter",
  );
});

ok("but the PROMISE is still swallowed — an unhandled rejection kills the server", () => {
  const jobs = read("src/lib/jobs.ts");
  assert.match(jobs, /promise\.catch\(\(\)\s*=>\s*\{\}\)/);
  assert.match(capture, /void ensureAnalysis/, "capture must not start awaiting the model");
});

ok("the garment is still marked before the throw, not after", () => {
  const catchBlock = queue.slice(queue.indexOf("} catch (err) {"), queue.indexOf("throw err;"));
  assert.match(catchBlock, /markLabelFailed/);
});

/*
  THE BACKFILL PREDICATE. The obvious one finds none of the 21, because their
  flags say the opposite of what happened to them.
*/
ok("relabel asks the evidence, not the flags", () => {
  assert.ok(
    !/label_state IN|labelState,\s*"pending"\)\s*,?\s*\n?\s*\)?\s*$/m.test(relabel) ||
      /hasBeenRead/.test(relabel),
    "relabel must not select on label_state alone",
  );
  assert.match(relabel, /itemAnalyses/, "it should look for a recorded analysis");
  assert.match(relabel, /hasBeenRead/);
});

ok("relabel refuses to overwrite a human endorsement", () => {
  assert.match(relabel, /ENDORSED/);
  assert.match(relabel, /"confirmed"/);
  assert.match(relabel, /"edited"/);
  assert.ok(
    !/reviewedAt\b[^\n]*ENDORSED/.test(relabel),
    "endorsement is reviewed_via, never reviewed_at alone",
  );
});

ok("relabel moves a garment back to pending, or the call is a silent no-op", () => {
  assert.match(relabel, /labelState:\s*"pending"/);
});

ok("and it is a DRY RUN unless told otherwise", () => {
  assert.match(relabel, /const RUN = process\.argv\.includes\("--run"\)/);
  assert.match(relabel, /DRY RUN/);
});

ok("it stops when the budget is spent rather than spending past it", () => {
  assert.match(relabel, /withinBudget/);
  assert.match(relabel, /Budget spent/);
});

console.log(failures ? `\n${failures} failed` : "\nall good");
process.exit(failures ? 1 : 0);
