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
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { cutout } from "../src/lib/vision/cutout";
import { cutoutsEnabled, modelWanted } from "../src/lib/vision/queue";

/*
 * Guard the LICENCE as well as the memory, because the app now has accounts.
 *
 * Until 2026-09-19 the AGPL matting model was merely a thing to deal with
 * later: running Clother for one household conveys it to nobody and nothing is
 * owed. Other people can log in now, so conveying it is exactly what the app
 * does, and an AGPL dependency would oblige us to offer every user the complete
 * source of this entire application.
 *
 * The trap this closes is small and extremely plausible: `model-cutout.ts` and
 * its `.d.ts` are still here on purpose — they are the contract a permissively
 * licensed replacement has to meet — so the obvious way to "fix" cutouts is to
 * reinstall the package that file names. That would re-trip the obligation
 * silently, in a commit that looks like a one-line dependency bump.
 *
 * So it fails the build instead. See LICENSING.md for the replacement stack:
 * onnxruntime-node (MIT) with U²-Net or ISNet weights (Apache-2.0).
 */
const COPYLEFT = ["@imgly/background-removal-node", "@imgly/background-removal"];
const manifest = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, "..", "package.json"), "utf8"),
) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
const declared = { ...manifest.dependencies, ...manifest.devDependencies };
const copyleftPresent = COPYLEFT.filter((name) => name in declared);

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="700" height="900">
  <rect width="700" height="900" fill="#efece6"/>
  <path d="M230 160 L300 130 Q350 190 400 130 L470 160 L590 240 L540 310 L490 275 L490 730 L210 730 L210 275 L160 310 L110 240 Z" fill="#2f4562"/>
</svg>`;

const failures: string[] = [];
const check = (name: string, ok: boolean, detail: string) => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${name} — ${detail}`);
  if (!ok) failures.push(name);
};

check(
  "no AGPL dependency, now that other people can log in",
  copyleftPresent.length === 0,
  copyleftPresent.length ? `found ${copyleftPresent.join(", ")} — see LICENSING.md` : "package.json is clean",
);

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

/*
 * And the same property measured on the real code path, because everything
 * above tests the pieces rather than the call.
 *
 * Deleting `{ strategy: "floodfill" }` from the fallback in queue.ts — which is
 * exactly the bug that took production down — passes every assertion above.
 * They prove `cutout()` CAN be forced and that `modelWanted()` maps correctly;
 * none of them proves the fallback actually forces it. So this runs
 * `ensureCutout` for real with the worker made unavailable, and measures what
 * the fallback costs the server in memory. Measured on this machine:
 *
 *   flood fill        9.4 MB
 *   the model       802.8 MB      <- in a 1GB container, with Next in it too
 *
 * The gap is not subtle, which is what makes RSS a good assertion here rather
 * than a flaky one. 802MB is also the real answer to "why did every upload
 * 502": not the 149MB of weights alone, but the weights plus the ONNX runtime
 * plus its working buffers, all inside the process serving the request.
 *
 * The worker is made unavailable by running from a directory that has no
 * `scripts/` in it, because queue.ts builds the worker path from cwd. A worker
 * that cannot spawn is precisely the failure the fallback exists for.
 */
const MAX_FALLBACK_RSS_MB = 100;
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "cutout-guard-"));
try {
  const root = path.resolve(import.meta.dirname, "..");
  fs.writeFileSync(
    path.join(sandbox, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        module: "esnext",
        moduleResolution: "bundler",
        target: "es2022",
        baseUrl: ".",
        paths: { "@/*": [path.join(root, "src", "*")] },
      },
    }),
  );
  // Everything the app reads from cwd, EXCEPT scripts/ — that omission is the test.
  fs.symlinkSync(path.join(root, "node_modules"), path.join(sandbox, "node_modules"));
  fs.symlinkSync(path.join(root, "migrations"), path.join(sandbox, "migrations"));

  const out = execFileSync(
    process.execPath,
    [path.join(root, "node_modules", "tsx", "dist", "cli.mjs"), path.join(root, "scripts", "cutout-fallback-rss.mts")],
    {
      cwd: sandbox,
      env: {
        ...process.env,
        CLOTHER_CUTOUT: "auto",
        CLOTHER_DATA_DIR: path.join(sandbox, "data"),
      },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  const line = out.trim().split("\n").filter((l) => l.startsWith("{")).pop() ?? "{}";
  const { produced, rssDeltaMB } = JSON.parse(line) as { produced: boolean; rssDeltaMB: number };

  check(
    "the in-process fallback does not load the model",
    typeof rssDeltaMB === "number" && rssDeltaMB < MAX_FALLBACK_RSS_MB,
    `the server grew ${rssDeltaMB}MB running it (budget ${MAX_FALLBACK_RSS_MB}MB; the model costs ~800MB)`,
  );
  check("the fallback still produces a cutout", produced === true, `produced === ${produced}`);
} catch (err) {
  check("the in-process fallback could be measured", false, String(err).split("\n")[0]);
} finally {
  fs.rmSync(sandbox, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`\n${failures.length} failed: ${failures.join(", ")}`);
  process.exit(1);
}
console.log("\nall good");
