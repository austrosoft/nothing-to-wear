/**
 * Regenerates cutouts for stored photos.
 *
 * Cutouts are made off the upload path now, so this is mostly a way to force
 * the queue to drain rather than waiting for each photo to be looked at. It is
 * also how you re-cut everything after changing strategy.
 *
 * Works from the retained original, so a re-cut is never a re-derivation of a
 * re-derivation.
 *
 *   npm run recut          # only photos missing a cutout
 *   npm run recut -- --all # every photo, replacing existing cutouts
 */
import fs from "node:fs/promises";
import path from "node:path";
import { getDb, DATA_DIR } from "@/lib/db";
import * as t from "@/lib/db/schema";
import { hasVariant, readVariant, writeVariant } from "@/lib/storage/images";
import { cutout } from "@/lib/vision/cutout";

async function main() {
  const all = process.argv.includes("--all");
  const db = await getDb();
  const images = await db.select().from(t.images);

  let done = 0;
  let skipped = 0;
  let failed = 0;

  for (const image of images) {
    if (!all && (await hasVariant(image.id, "cutout"))) {
      skipped++;
      continue;
    }

    // Prefer the original. Photos stored before originals were retained fall
    // back to the rendition, which still works — it is just already lossy.
    const source = (await readVariant(image.id, "original")) ?? (await readVariant(image.id, "full"));
    if (!source) {
      console.warn(`${image.id}: nothing on disk to cut from`);
      failed++;
      continue;
    }

    const cut = await cutout(source);
    if (!cut) {
      // Not an error: a background with no clean cut is a real outcome, and
      // the app falls back to the photo.
      console.log(`${image.id}: no clean cut found`);
      failed++;
      continue;
    }

    await writeVariant(image.id, "cutout", cut.png);
    const origin = (await readVariant(image.id, "original")) ? "original" : "rendition";
    console.log(
      `${image.id}: cut from ${origin}, ${(cut.coverage * 100).toFixed(1)}% of the frame removed`,
    );
    done++;
  }

  console.log(`\n${done} re-cut, ${skipped} already had one, ${failed} left as the original photo.`);

  if (failed || done) {
    const uploads = path.join(DATA_DIR, "uploads");
    const files = await fs.readdir(uploads).catch(() => []);
    const originals = files.filter((f) => f.includes(".original.")).length;
    if (originals < images.length) {
      console.log(
        `\nNote: ${images.length - originals} photo(s) predate originals being kept, so they ` +
          `can only ever be re-cut from their rendition. Re-add them to get a clean source.`,
      );
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
