/**
 * Runs one cutout in a worker thread.
 *
 * The model pegs a core for several seconds. In the Next server process that
 * blocks the event loop, and the symptom is not a slow cutout — it is the whole
 * app going unresponsive: navigations fail with "Failed to fetch RSC payload",
 * chunks fail to load, and the app looks broken at exactly the moment someone
 * is photographing a wardrobe and triggering a dozen of these.
 *
 * A forked child process, not a worker thread. A thread was tried first and
 * could not load the model at all: Next registers module-resolution hooks that
 * a thread inherits, and the import came back "Failed to load external module".
 * A separate process with no inherited loader flags resolves it normally, and
 * the ~100ms spawn is nothing against three seconds of inference.
 *
 * Plain .mjs on purpose: this needs a real file on disk, outside the bundler,
 * so it can be spawned by path. Model work only — the flood-fill fallback stays
 * in-process, where it is fast enough not to matter.
 */
import fs from "node:fs/promises";
import sharp from "sharp";

const send = (msg) => process.send?.(msg);

async function main() {
  const [sourcePath, outPath] = process.argv.slice(2);

  const { removeBackground } = await import("@imgly/background-removal-node");

  const input = await fs.readFile(sourcePath);
  // Orient before the model sees it, so the cutout matches the renditions.
  const oriented = await sharp(input, { failOn: "none" })
    .autoOrient()
    .jpeg({ quality: 95 })
    .toBuffer();

  const blob = await removeBackground(new Blob([new Uint8Array(oriented)], { type: "image/jpeg" }), {
    output: { format: "image/png" },
  });
  const png = Buffer.from(await blob.arrayBuffer());

  // Coverage is reported for the same reason the other strategies report it:
  // an implausible value means the result should not be trusted.
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let kept = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    if (data[i + 3] >= 128) kept++;
  }

  await fs.writeFile(outPath, png);
  send({ ok: true, coverage: 1 - kept / (info.width * info.height) });
  process.exit(0);
}

main().catch((err) => {
  send({ ok: false, error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
