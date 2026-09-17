/**
 * Guard: the in-process cutout fallback must never run the matting model.
 *
 * The model is ~149MB of weights and it does not fit alongside the Next server
 * in a 1GB container. It is therefore isolated in a worker process — but that
 * isolation was once defeated by the fallback that runs when the worker fails:
 * it called `cutout()` with no override, which re-read CLOTHER_CUTOUT, found
 * "auto", and loaded the same weights inside the server. The worker was killed
 * for being too big and the fallback then made the server too big. Every upload
 * OOM-killed production and returned a 502 that looked like a failed deploy.
 *
 * So this asserts the property that keeps the server alive rather than the code
 * that currently implements it: with CLOTHER_CUTOUT=auto — the setting that
 * WOULD choose the model — a forced "floodfill" still gets the flood fill.
 *
 * Run: npx tsx scripts/cutout-isolation.mts
 */
import sharp from "sharp";
import { cutout } from "../src/lib/vision/cutout";
import { cutoutsEnabled, modelWanted } from "../src/lib/vision/queue";

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="700" height="900">
  <rect width="700" height="900" fill="#efece6"/>
  <path d="M230 160 L300 130 Q350 190 400 130 L470 160 L590 240 L540 310 L490 275 L490 730 L210 730 L210 275 L160 310 L110 240 Z" fill="#2f4562"/>
</svg>`;

const failures: string[] = [];
const check = (name: string, ok: boolean, detail: string) => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${name} — ${detail}`);
  if (!ok) failures.push(name);
};

const buf = await sharp(Buffer.from(svg)).png().toBuffer();

process.env.CLOTHER_CUTOUT = "auto";
const forced = await cutout(buf, { strategy: "floodfill" });
check(
  "forced floodfill wins over CLOTHER_CUTOUT=auto",
  forced?.strategy === "floodfill",
  forced ? `got ${forced.strategy}` : "got null",
);

// Not an assertion about which strategy `auto` picks — only a note in the
// output, so a reader can see whether the model was even available to be
// wrongly chosen. On a machine without the optional dependency this says
// "floodfill" and the test above proves less; that is worth knowing.
const unforced = await cutout(buf);
console.log(`note  CLOTHER_CUTOUT=auto without an override selects: ${unforced?.strategy ?? "null"}`);

process.env.CLOTHER_CUTOUT = "none";
check(
  "the kill switch still wins over a forced strategy",
  (await cutout(buf, { strategy: "floodfill" })) === null,
  "CLOTHER_CUTOUT=none returned null",
);

process.env.CLOTHER_CUTOUT = "auto";
check(
  "an unknown strategy returns null rather than falling through to the model",
  (await cutout(buf, { strategy: "nonsense" })) === null,
  "unknown name returned null",
);

// The worker (scripts/cutout-worker.mjs) is model-only, and the queue used to
// spawn it for every job whatever CLOTHER_CUTOUT said. So "floodfill" — the
// setting whose entire purpose is keeping the model out of a 1GB container —
// loaded the model anyway. Asking for the flood fill must mean the model never
// loads at all.
for (const [value, wanted] of [
  ["floodfill", false],
  ["auto", true],
  ["model", true],
  ["none", false],
] as const) {
  process.env.CLOTHER_CUTOUT = value;
  check(
    `CLOTHER_CUTOUT=${value} ${wanted ? "spawns" : "never spawns"} the model worker`,
    modelWanted() === wanted,
    `modelWanted() === ${modelWanted()}`,
  );
}

process.env.CLOTHER_CUTOUT = "floodfill";
check(
  "floodfill still counts as cutouts being enabled",
  cutoutsEnabled() === true,
  "cutoutsEnabled() === true",
);

if (failures.length) {
  console.error(`\n${failures.length} failed: ${failures.join(", ")}`);
  process.exit(1);
}
console.log("\nall good");
