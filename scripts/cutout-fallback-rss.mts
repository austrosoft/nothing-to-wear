/**
 * Runs the in-process cutout fallback for real and reports what it cost the
 * server in memory. Driven by scripts/cutout-isolation.mts — not run directly.
 *
 * It must be started from a working directory that does NOT contain
 * `scripts/cutout-worker.mjs`, because `queue.ts` builds the worker path from
 * `process.cwd()`. A worker that cannot be spawned is exactly the failure the
 * fallback exists for, and it is the only way to reach that code path on
 * demand.
 *
 * Prints one line of JSON: { produced, rssDeltaMB }.
 */
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { ingestPhoto } from "../src/lib/pipeline/ingest";
import { ensureCutout } from "../src/lib/vision/queue";

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="700" height="900">
  <rect width="700" height="900" fill="#efece6"/>
  <path d="M230 160 L300 130 Q350 190 400 130 L470 160 L590 240 L540 310 L490 275 L490 730 L210 730 L210 275 L160 310 L110 240 Z" fill="#2f4562"/>
</svg>`;

const photo = await sharp(Buffer.from(svg)).jpeg().toBuffer();
const { image } = await ingestPhoto(photo, "image/jpeg");

// Measured after ingest, so sharp's own buffers are already accounted for and
// what is left to grow is whatever the cutout path loads.
if (global.gc) global.gc();
const before = process.memoryUsage().rss;

const produced = await ensureCutout(image.id);

if (global.gc) global.gc();
const after = process.memoryUsage().rss;

console.log(
  JSON.stringify({
    produced,
    rssDeltaMB: Math.round(((after - before) / 1024 / 1024) * 10) / 10,
    workerPath: path.join(process.cwd(), "scripts", "cutout-worker.mjs"),
    tmp: os.tmpdir(),
  }),
);
process.exit(0);
