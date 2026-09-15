/**
 * Regenerates the cutout for stored photos that do not have one.
 *
 * Needed after a fix to the cutout stage: photos already in the closet were
 * ingested by the broken version and silently kept their background. Rather
 * than re-photographing a wardrobe, re-cut what is on disk.
 *
 * Works from the `full` rendition, since the original upload is not retained —
 * that rendition is already auto-oriented and at 1400px is plenty for a mask.
 *
 *   npm run recut          # only photos missing a cutout
 *   npm run recut -- --all # every photo, replacing existing cutouts
 */
import { getDb } from "@/lib/db";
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

    const full = await readVariant(image.id, "full");
    if (!full) {
      console.warn(`${image.id}: no stored rendition, skipping`);
      failed++;
      continue;
    }

    const cut = await cutout(full);
    if (!cut) {
      // Not an error: a busy background legitimately has no clean cut, and the
      // app falls back to the original photo.
      console.log(`${image.id}: no clean cut found`);
      failed++;
      continue;
    }

    await writeVariant(image.id, "cutout", cut.png);
    console.log(`${image.id}: cut, ${(cut.coverage * 100).toFixed(1)}% of the frame removed`);
    done++;
  }

  console.log(
    `\n${done} re-cut, ${skipped} already had one, ${failed} left as the original photo.`,
  );
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
