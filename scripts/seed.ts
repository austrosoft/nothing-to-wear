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
async function garmentPhoto(shade: string) {
  const garment = await sharp({
    create: { width: 900, height: 1200, channels: 4, background: shade },
  })
    .png()
    .toBuffer();

  return sharp({ create: { width: 1600, height: 2000, channels: 3, background: "#eae6df" } })
    .composite([{ input: garment, top: 380, left: 350 }])
    .jpeg({ quality: 82 })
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
