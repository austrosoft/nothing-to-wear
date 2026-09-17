/**
 * One model run, one number. Driven by scripts/cutout-memory.mjs.
 *
 * A separate file rather than a string written to a temp directory, because
 * module resolution follows the file's location: a child in /tmp cannot find
 * sharp or the model, whatever the working directory says.
 *
 * Reports VmHWM — the kernel's high-water mark for this process — rather than
 * sampling process.memoryUsage() and hoping to catch the peak, which for a
 * burst of ONNX allocation is exactly the thing sampling misses.
 */
import fs from "node:fs/promises";
import sharp from "sharp";

const [file, widthArg, modelArg] = process.argv.slice(2);
const width = Number(widthArg);
// "small" | "medium" | "large"; omitted means the package default.
const model = modelArg && modelArg !== "default" ? modelArg : undefined;

const { removeBackground } = await import("@imgly/background-removal-node");

let input = await fs.readFile(file);
if (width > 0) {
  input = await sharp(input).resize({ width, withoutEnlargement: true }).jpeg({ quality: 92 }).toBuffer();
}
const meta = await sharp(input).metadata();

const started = Date.now();
const blob = await removeBackground(new Blob([new Uint8Array(input)], { type: "image/jpeg" }), {
  output: { format: "image/png" },
  ...(model ? { model } : {}),
});
const png = Buffer.from(await blob.arrayBuffer());
const elapsed = Date.now() - started;

const status = await fs.readFile("/proc/self/status", "utf8");
const peakKb = Number(/VmHWM:\s+(\d+)/.exec(status)?.[1] ?? 0);
// Coverage tells us whether a cheaper model still finds the garment, because
// "fits in memory" is worthless if the cut is unusable.
const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
let opaque = 0;
for (let i = 3; i < data.length; i += info.channels) if (data[i] > 128) opaque += 1;
const kept = opaque / (info.width * info.height);
console.log(JSON.stringify({ px: `${meta.width}x${meta.height}`, peakMB: Math.round(peakKb / 1024), elapsed, kept: Math.round(kept * 1000) / 1000 }));
