/**
 * Dominant-colour extraction. Models are good at naming a colour and bad at
 * guessing its hex, so we measure the pixels ourselves and let Claude name what
 * we measured. Transparent pixels are skipped, so running this on a cutout
 * yields the garment's colours rather than the room's.
 */
import sharp from "sharp";

export interface PaletteEntry {
  hex: string;
  /** Share of sampled garment pixels, 0..1. */
  weight: number;
}

const SAMPLE_WIDTH = 96;
/** Colours are bucketed to this many levels per channel before counting. */
const LEVELS = 6;

function toHex(r: number, g: number, b: number) {
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
}

export async function extractPalette(input: Buffer, max = 4): Promise<PaletteEntry[]> {
  const { data, info } = await sharp(input, { failOn: "none" })
    .rotate()
    .resize({ width: SAMPLE_WIDTH, withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const buckets = new Map<number, { r: number; g: number; b: number; n: number }>();
  let counted = 0;

  for (let i = 0; i < data.length; i += info.channels) {
    const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
    if (a < 128) continue; // background, knocked out by the cutout stage

    const key =
      Math.floor((r / 256) * LEVELS) * LEVELS * LEVELS +
      Math.floor((g / 256) * LEVELS) * LEVELS +
      Math.floor((b / 256) * LEVELS);

    const bucket = buckets.get(key) ?? { r: 0, g: 0, b: 0, n: 0 };
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    bucket.n += 1;
    buckets.set(key, bucket);
    counted++;
  }

  if (!counted) return [];

  return [...buckets.values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, max)
    .map((b) => ({
      hex: toHex(b.r / b.n, b.g / b.n, b.b / b.n),
      weight: Number((b.n / counted).toFixed(3)),
    }));
}
