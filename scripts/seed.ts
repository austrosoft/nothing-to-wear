/**
 * Fills the closet with believable garments so the app can be measured under
 * the load it actually runs under.
 *
 * This exists because an empty closet hides the things that make the app feel
 * slow: every card requests a cutout, a missing cutout is served as the FULL
 * photo with `no-store`, and none of that costs anything when there are no
 * cards. Measuring navigation against an empty database says "instant" while
 * the real app stutters.
 *
 *   CLOTHER_DATA_DIR=/tmp/seeded npx tsx scripts/seed.ts 24
 *
 * Never point this at the real data directory.
 */
import sharp from "sharp";
import { ingestPhoto } from "@/lib/pipeline/ingest";
import { createItem } from "@/lib/items/repo";
import { CATEGORIES } from "@/lib/taxonomy";

const COUNT = Number(process.argv[2] ?? 24);

const SHADES = [
  "#8c4a32", "#2f3a4a", "#6b7a5e", "#d9c7a7", "#3a3336",
  "#7a5c8c", "#c2603f", "#46617a", "#8a8f7d", "#5c3f33",
];

/**
 * Photo-sized on purpose: 1600x2000 is the ballpark of a phone camera shot, and
 * the cost of serving one of these instead of a thumbnail is exactly what this
 * script exists to expose.
 */
/**
 * Textured, not flat.
 *
 * A flat colour block compresses to almost nothing as PNG, which badly
 * understates exactly the cost this fixture exists to expose: a full-resolution
 * cutout of a real garment is megabytes precisely because photographic noise is
 * incompressible. Measuring rendition sizes against flat fixtures reported an
 * 8x saving where real photos give orders of magnitude.
 */
async function garmentPhoto(shade: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(shade.slice(i, i + 2), 16));

  const gw = 900;
  const gh = 1200;
  const grain = Buffer.alloc(gw * gh * 4);
  for (let i = 0; i < grain.length; i += 4) {
    const n = Math.floor(Math.random() * 46) - 23;
    grain[i] = Math.max(0, Math.min(255, r + n));
    grain[i + 1] = Math.max(0, Math.min(255, g + n));
    grain[i + 2] = Math.max(0, Math.min(255, b + n));
    grain[i + 3] = 255;
  }
  const garment = await sharp(grain, { raw: { width: gw, height: gh, channels: 4 } })
    .png()
    .toBuffer();

  const bw = 1600;
  const bh = 2000;
  const floor = Buffer.alloc(bw * bh * 3);
  for (let i = 0; i < floor.length; i += 3) {
    const n = Math.floor(Math.random() * 30);
    floor[i] = 214 + n - 15;
    floor[i + 1] = 210 + n - 15;
    floor[i + 2] = 199 + n - 15;
  }

  return sharp(floor, { raw: { width: bw, height: bh, channels: 3 } })
    .composite([{ input: garment, top: 380, left: 350 }])
    .jpeg({ quality: 85 })
    .toBuffer();
}

async function main() {
  console.log(`Seeding ${COUNT} items into ${process.env.CLOTHER_DATA_DIR ?? "./data"}`);
  for (let i = 0; i < COUNT; i++) {
    const shade = SHADES[i % SHADES.length];
    const category = CATEGORIES[i % CATEGORIES.length];
    const photo = await garmentPhoto(shade);
    const { image } = await ingestPhoto(photo, "image/jpeg");
    await createItem(
      {
        name: `${category} ${i + 1}`,
        category,
        colors: [{ name: "brown", hex: shade }],
        seasons: ["all"],
        status: "owned",
      } as never,
      [image.id],
    );
    process.stdout.write(".");
  }
  console.log(`\nSeeded ${COUNT} items.`);
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
