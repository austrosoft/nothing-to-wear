#!/usr/bin/env node
/**
 * What the matting model actually costs, per input size.
 *
 * The model was written off as "does not fit in a 1GB container" on a single
 * measurement: 802MB, taken with a full-resolution phone photo going straight
 * into it. But ONNX working memory scales with pixels, and the worker resizes
 * NOTHING — it hands the model a 12MP image and then the number gets quoted as
 * a property of the model.
 *
 * So this measures peak RSS per input width, in a fresh process each time,
 * reading VmHWM from the kernel rather than sampling and hoping to catch the
 * peak. If a smaller input fits, the real cutout is an engineering choice
 * rather than a hardware purchase — and the mask is upscaled back to full
 * resolution afterwards regardless, which is what the flood fill already does.
 *
 *   node scripts/cutout-memory.mjs
 *   node scripts/cutout-memory.mjs 512 768 1024
 */
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";

const WIDTHS = process.argv.slice(2).map(Number).filter(Boolean);
const SIZES = WIDTHS.length ? WIDTHS : [0, 1600, 1024, 768, 512];

/** A garment on a plain background, at the size a phone actually produces. */
async function photo() {
  const w = 3024;
  const h = 4032;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <rect width="${w}" height="${h}" fill="#e8e4dc"/>
    <path d="M980 700 L1300 560 Q1512 840 1724 560 L2044 700 L2560 1050 L2320 1360 L2100 1210 L2100 3200 L920 3200 L920 1210 L700 1360 L460 1050 Z" fill="#33415c"/>
  </svg>`;
  const file = path.join(os.tmpdir(), "clother-mem-source.jpg");
  await sharp(Buffer.from(svg)).jpeg({ quality: 92 }).toFile(file);
  return file;
}

const source = await photo();
const childFile = path.join(import.meta.dirname, "cutout-memory-child.mjs");

console.log(`\n  source: ${path.basename(source)} (3024x4032, what a phone produces)`);
console.log(`  peak RSS measured from /proc/self/status VmHWM, fresh process each time\n`);
console.log("  input width      pixels      peak RSS     time      fits 1GB with Next?");
console.log("  ---------------------------------------------------------------------");

const SERVER_MB = 200; // Next plus its working set, measured at ~136-275MB in production.
for (const width of SIZES) {
  let line;
  try {
    const out = execFileSync(process.execPath, [childFile, source, String(width)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      cwd: path.resolve(import.meta.dirname, ".."),
    });
    const { px, peakMB, elapsed } = JSON.parse(out.trim().split("\n").pop());
    const fits = peakMB + SERVER_MB < 1024;
    line = `  ${(width || "full").toString().padEnd(12)} ${px.padEnd(12)} ${String(peakMB + "MB").padStart(8)} ${String(elapsed + "ms").padStart(9)}      ${fits ? "yes" : "NO"}`;
  } catch (err) {
    line = `  ${(width || "full").toString().padEnd(12)} failed: ${String(err).split("\n")[0].slice(0, 60)}`;
  }
  console.log(line);
}

console.log(`\n  "fits" allows ${SERVER_MB}MB for the Next server, which idles at 136MB in production\n`);
