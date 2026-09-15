/**
 * End-to-end check of the non-AI half of the pipeline: capture → clean up →
 * wardrobe → search. Deliberately needs no API key, so it can be run on every
 * change without spending anything.
 *
 *   CLOTHER_DATA_DIR=/tmp/clother-smoke npx tsx scripts/smoke.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import sharp from "sharp";
import { ingestPhoto } from "@/lib/pipeline/ingest";
import { extractPalette } from "@/lib/vision/palette";
import { createItem, deleteItem, getItem, listItems, updateItem } from "@/lib/items/repo";
import { readVariant } from "@/lib/storage/images";

/** A "garment": a rust-coloured blob on a plain pale background. */
async function fakeGarmentPhoto() {
  const W = 800;
  const H = 800;
  const garment = await sharp({
    create: { width: 420, height: 520, channels: 4, background: "#8c4a32" },
  })
    .png()
    .toBuffer();

  return sharp({
    create: { width: W, height: H, channels: 3, background: "#eae6df" },
  })
    .composite([{ input: garment, top: 140, left: 190 }])
    .jpeg()
    .toBuffer();
}

/** Largest per-channel difference between two #rrggbb colours. */
function channelDistance(a: string, b: string) {
  const parse = (hex: string) =>
    [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const [ar, ag, ab] = parse(a);
  const [br, bg, bb] = parse(b);
  return Math.max(Math.abs(ar - br), Math.abs(ag - bg), Math.abs(ab - bb));
}

/**
 * The same garment, but stored the way a phone stores a portrait photo:
 * landscape pixels plus an EXIF tag saying to rotate 90°.
 */
async function rotatedGarmentPhoto() {
  const garment = await sharp({
    create: { width: 520, height: 420, channels: 4, background: "#8c4a32" },
  })
    .png()
    .toBuffer();

  return sharp({ create: { width: 900, height: 600, channels: 3, background: "#eae6df" } })
    .composite([{ input: garment, top: 90, left: 190 }])
    .jpeg()
    .withMetadata({ orientation: 6 })
    .toBuffer();
}

async function main() {
  const photo = await fakeGarmentPhoto();

  // ---- capture + clean up -------------------------------------------------
  const ingested = await ingestPhoto(photo, "image/jpeg");
  console.log(
    `ingest: image=${ingested.image.id} cutout=${ingested.hasCutout}` +
      (ingested.cutoutCoverage ? ` coverage=${(ingested.cutoutCoverage * 100).toFixed(1)}%` : ""),
  );
  assert.ok(ingested.hasCutout, "expected a cutout on a plain background");

  // The garment is 420x520 of an 800x800 frame, so ~66% of the frame is background.
  assert.ok(
    ingested.cutoutCoverage! > 0.55 && ingested.cutoutCoverage! < 0.75,
    `cutout coverage ${ingested.cutoutCoverage} is outside the expected range`,
  );

  for (const variant of ["full", "thumb", "cutout"] as const) {
    assert.ok(await readVariant(ingested.image.id, variant), `missing ${variant} rendition`);
  }

  // Re-ingesting identical bytes must reuse the row rather than duplicate it.
  const again = await ingestPhoto(photo, "image/jpeg");
  assert.equal(again.image.id, ingested.image.id, "identical photo should dedupe");

  // ---- EXIF-rotated photos, i.e. every portrait shot from a phone ---------
  // Regression: metadata() reports the stored pixels, not what auto-orientation
  // produces, so the mask was built at the pre-rotation size and sharp rejected
  // the composite. Every portrait photo silently kept its background.
  const rotated = await ingestPhoto(await rotatedGarmentPhoto(), "image/jpeg");
  assert.ok(rotated.hasCutout, "a portrait (EXIF-rotated) photo must still get a cutout");
  const rotatedFull = await readVariant(rotated.image.id, "full");
  const rotatedMeta = await sharp(rotatedFull!).metadata();
  assert.ok(
    rotatedMeta.width! < rotatedMeta.height!,
    `auto-orientation failed: stored ${rotatedMeta.width}x${rotatedMeta.height}, expected portrait`,
  );
  assert.equal(rotated.image.width, rotatedMeta.width, "row width must be the post-rotation width");
  assert.equal(rotated.image.height, rotatedMeta.height, "row height must be the post-rotation height");
  console.log(
    `exif rotation: ${rotatedMeta.width}x${rotatedMeta.height} portrait, ` +
      `cutout coverage ${(rotated.cutoutCoverage! * 100).toFixed(1)}%`,
  );

  // ---- palette, measured off the cutout so it reads fabric not floor ------
  const cut = await readVariant(ingested.image.id, "cutout");
  const palette = await extractPalette(cut!);
  console.log("palette:", palette.map((p) => `${p.hex} ${(p.weight * 100).toFixed(0)}%`).join(", "));
  assert.ok(palette.length > 0, "expected at least one colour");
  // The garment is #8c4a32 on a #eae6df background. If the cut worked, the
  // background is transparent and skipped, so the garment must dominate —
  // checking the weight alone would also pass on a cut that removed nothing.
  assert.ok(
    channelDistance(palette[0].hex, "#8c4a32") < 24,
    `dominant colour ${palette[0].hex} is not the garment — the cut kept the background`,
  );
  assert.ok(palette[0].weight > 0.9, `garment colour only ${palette[0].weight} of the cutout`);

  // ---- wardrobe -----------------------------------------------------------
  const item = await createItem(
    {
      name: "Rust linen overshirt",
      category: "outerwear",
      colors: [{ name: "rust", hex: palette[0].hex }],
      material: "linen",
      seasons: ["spring", "fall"],
      formality: 3,
      styleDescription: "Warm earthy layer that carries a neutral outfit.",
    },
    [ingested.image.id],
  );
  console.log(`item: ${item.id} "${item.name}"`);
  assert.equal(item.imageIds[0], ingested.image.id);
  assert.equal(item.primaryImageId, ingested.image.id);

  // ---- search -------------------------------------------------------------
  for (const query of ["rust", "linen", "overshirt", "lin"]) {
    const hits = await listItems({ q: query });
    assert.ok(
      hits.some((i) => i.id === item.id),
      `search "${query}" did not find the item`,
    );
  }
  assert.equal((await listItems({ q: "wellington boots" })).length, 0, "expected no match");
  // A malformed fts5 expression must degrade to "no results", never a crash.
  assert.equal((await listItems({ q: '"unbalanced' })).length, 0);
  console.log("search: all queries behaved");

  // ---- update re-indexes --------------------------------------------------
  await updateItem(item.id, { name: "Rust chore jacket", brand: "Carhartt" });
  assert.ok((await listItems({ q: "carhartt" })).some((i) => i.id === item.id), "update must reindex");
  assert.equal((await getItem(item.id))!.name, "Rust chore jacket");
  assert.equal((await listItems({ q: "overshirt" })).length, 0, "stale terms must be dropped");

  // ---- filters ------------------------------------------------------------
  assert.ok((await listItems({ category: "outerwear" })).some((i) => i.id === item.id));
  assert.equal((await listItems({ category: "shoes" })).length, 0);

  // ---- delete cleans up the index ----------------------------------------
  assert.ok(await deleteItem(item.id));
  assert.equal(await getItem(item.id), null);
  assert.equal((await listItems({ q: "carhartt" })).length, 0, "delete must clear the index");

  console.log("\nAll pipeline checks passed.");
}

main()
  .then(() => process.exit(0))
  .catch(async (err) => {
    console.error("\nSmoke test failed:\n", err);
    process.exit(1);
  })
  .finally(async () => {
    if (process.env.CLOTHER_DATA_DIR?.includes("smoke")) {
      await fs.rm(process.env.CLOTHER_DATA_DIR, { recursive: true, force: true });
    }
  });
