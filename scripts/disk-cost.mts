/**
 * What a wardrobe costs on disk, measured rather than derived.
 *
 *   CLOTHER_DATA_DIR=/tmp/clother-cost npx tsx scripts/disk-cost.mts
 *
 * This exists because the wrong answer was in circulation for a day. The
 * belief was "~20MB a garment, because the cutout is a full-resolution PNG",
 * and two sessions planned a WebP-vs-PNG conversion off it. Both halves were
 * wrong:
 *
 *   - THERE ARE NO CUTOUTS. The AGPL dependency was uninstalled, so nothing
 *     writes one; a seeded closet contains zero cutout files.
 *   - EVERYTHING DERIVED IS ALREADY WEBP. `variantPath` only ever chooses PNG
 *     for `cutout`, which is the one rendition that does not exist.
 *
 * The actual cost is the ORIGINAL, kept untouched, at whatever the phone shot.
 * On a 3024x4032 iPhone photo that is 5.87 of the 6.56 MB a single photo adds
 * — 89% of it — against 0.69 MB for the `full` WebP the app actually serves
 * from. At five photos a garment that is ~33MB, which is what makes a 10GB
 * volume roughly three hundred garments rather than thousands.
 *
 * So the lever is not the format. It is whether the untouched upload is worth
 * keeping, and `storage/images.ts` has a real reason for keeping it: every
 * later derivation comes from it, including renditions that do not exist yet.
 * That is a trade to decide deliberately, not a compression bug to fix.
 */
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";
import { ingestPhoto } from "@/lib/pipeline/ingest";
import { DATA_DIR } from "@/lib/db";

/** The iPhone 15 Pro Max main camera, which is the target device. */
const W = Number(process.env.PHOTO_W ?? 3024);
const H = Number(process.env.PHOTO_H ?? 4032);

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) =>
      e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)],
    );
}
const mb = (n: number) => `${(n / 1e6).toFixed(2)} MB`;

async function main() {
  /*
   * Photographic grain, not a flat colour. A flat block compresses to almost
   * nothing and would understate every number here — the same reason
   * `scripts/seed.ts` textures its fixtures.
   */
  const raw = Buffer.alloc(W * H * 3);
  for (let i = 0; i < raw.length; i += 3) {
    const n = Math.floor(Math.random() * 60);
    raw[i] = 90 + n;
    raw[i + 1] = 80 + n;
    raw[i + 2] = 70 + n;
  }
  const photo = await sharp(raw, { raw: { width: W, height: H, channels: 3 } })
    .jpeg({ quality: 92 })
    .toBuffer();

  const uploads = path.join(DATA_DIR, "uploads");
  console.log(`A ${W}x${H} photo off the camera: ${mb(photo.length)}\n`);

  const { image } = await ingestPhoto(photo, "image/jpeg");
  const mine = walk(uploads).filter((f) => f.includes(image.id));
  const total = mine.reduce((n, f) => n + fs.statSync(f).size, 0);

  for (const f of mine.sort(
    (a, b) => fs.statSync(b).size - fs.statSync(a).size,
  )) {
    const size = fs.statSync(f).size;
    const share = ((size / total) * 100).toFixed(0).padStart(3);
    console.log(
      `  ${path.basename(f).split(".").slice(1).join(".").padEnd(14)} ${mb(size).padStart(9)}  ${share}%`,
    );
  }

  console.log(`\n  one photo        ${mb(total).padStart(9)}`);
  console.log(
    `  five photos      ${mb(total * 5).padStart(9)}   (MAX_PHOTOS_PER_ITEM)`,
  );
  console.log(
    `\n  a 10GB volume holds roughly ${Math.floor(10e9 / (total * 5))} garments at five photos each,`,
  );
  console.log(`  or ${Math.floor(10e9 / total)} at one.`);

  /*
   * `chip`, `card` and `detail` are derived on demand and are not counted
   * above, because a garment nobody has looked at has none of them. They are
   * small — tens of kilobytes — and do not change the conclusion.
   */
  console.log(
    `\n  chip/card/detail are derived on demand and add tens of KB each.`,
  );
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
