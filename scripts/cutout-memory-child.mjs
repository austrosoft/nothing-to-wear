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

const [file, widthArg] = process.argv.slice(2);
const width = Number(widthArg);

const { removeBackground } = await import("@imgly/background-removal-node");

let input = await fs.readFile(file);
if (width > 0) {
  input = await sharp(input).resize({ width, withoutEnlargement: true }).jpeg({ quality: 92 }).toBuffer();
}
const meta = await sharp(input).metadata();

const started = Date.now();
const blob = await removeBackground(new Blob([new Uint8Array(input)], { type: "image/jpeg" }), {
  output: { format: "image/png" },
});
const png = Buffer.from(await blob.arrayBuffer());
const elapsed = Date.now() - started;

const status = await fs.readFile("/proc/self/status", "utf8");
const peakKb = Number(/VmHWM:\s+(\d+)/.exec(status)?.[1] ?? 0);
console.log(JSON.stringify({ px: `${meta.width}x${meta.height}`, peakMB: Math.round(peakKb / 1024), elapsed, out: png.length }));
