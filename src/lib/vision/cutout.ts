/**
 * "Clean up" stage: lift the garment off its background so outfit boards read
 * like a lookbook instead of a pile of snapshots.
 *
 * Strategies are pluggable. `floodfill` runs locally with no model and no API
 * and does well on garments shot against a plain wall, floor or hanger; it
 * degrades on busy backgrounds, which is why every result carries a `coverage`
 * score the caller can reject on. A learned matting model (or a hosted API)
 * drops in as another strategy without touching callers.
 */
import sharp from "sharp";
import { modelStrategy } from "./model-cutout";

export interface CutoutResult {
  /** RGBA PNG with the background knocked out. */
  png: Buffer;
  /** Fraction of pixels removed, 0..1. Implausible values mean a bad cut. */
  coverage: number;
  strategy: string;
}

export interface CutoutStrategy {
  name: string;
  isAvailable(): boolean;
  run(input: Buffer): Promise<CutoutResult | null>;
}

/** Work at this width; the mask is upscaled back to full resolution. */
const MASK_WIDTH = 384;
/** Per-channel distance below which a neighbouring pixel joins the background. */
const TOLERANCE = 26;
/** Outside this band the cut is almost certainly wrong. */
const MIN_COVERAGE = 0.04;
const MAX_COVERAGE = 0.96;

/**
 * Flood-fills inward from the border, comparing each pixel to the neighbour it
 * was reached from rather than to a single global colour, so gradients and
 * soft shadows are followed instead of cutting a hard ring around the subject.
 */
function floodFillMask(rgb: Buffer, width: number, height: number): Uint8Array {
  const total = width * height;
  const isBackground = new Uint8Array(total);
  // Ring buffer queue of pixel indices — far cheaper than Array.shift().
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const push = (idx: number) => {
    if (isBackground[idx]) return;
    isBackground[idx] = 1;
    queue[tail++] = idx;
  };

  for (let x = 0; x < width; x++) {
    push(x);
    push((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    push(y * width);
    push(y * width + width - 1);
  }

  const close = (a: number, b: number) => {
    const pa = a * 3;
    const pb = b * 3;
    return (
      Math.abs(rgb[pa] - rgb[pb]) < TOLERANCE &&
      Math.abs(rgb[pa + 1] - rgb[pb + 1]) < TOLERANCE &&
      Math.abs(rgb[pa + 2] - rgb[pb + 2]) < TOLERANCE
    );
  };

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % width;
    const y = (idx / width) | 0;

    if (x > 0 && !isBackground[idx - 1] && close(idx, idx - 1)) push(idx - 1);
    if (x < width - 1 && !isBackground[idx + 1] && close(idx, idx + 1)) push(idx + 1);
    if (y > 0 && !isBackground[idx - width] && close(idx, idx - width)) push(idx - width);
    if (y < height - 1 && !isBackground[idx + width] && close(idx, idx + width)) push(idx + width);
  }

  return isBackground;
}

export const floodFillStrategy: CutoutStrategy = {
  name: "floodfill",
  isAvailable: () => true,

  async run(input: Buffer): Promise<CutoutResult | null> {
    const source = sharp(input, { failOn: "none" }).autoOrient();
    const meta = await source.metadata();

    // metadata() describes the STORED pixels, not what auto-orientation will
    // produce: a portrait iPhone photo is stored landscape with an EXIF tag
    // saying "rotate me". Building the mask from meta.width/height therefore
    // sized it 900x600 for a 600x900 image, and sharp rejected the composite
    // with "Image to composite must have same dimensions or smaller" — so the
    // cutout failed on every portrait photo ever taken, silently, and the
    // original photo was shown instead, background and all.
    const width = meta.autoOrient?.width ?? meta.width;
    const height = meta.autoOrient?.height ?? meta.height;
    if (!width || !height) return null;

    const small = await source
      .clone()
      .resize({ width: MASK_WIDTH, withoutEnlargement: true })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const { width: sw, height: sh } = small.info;
    const background = floodFillMask(small.data, sw, sh);

    let removed = 0;
    // Alpha mask: 255 keeps the pixel, 0 drops it.
    const mask = Buffer.allocUnsafe(sw * sh);
    for (let i = 0; i < sw * sh; i++) {
      if (background[i]) {
        removed++;
        mask[i] = 0;
      } else {
        mask[i] = 255;
      }
    }

    const coverage = removed / (sw * sh);
    if (coverage < MIN_COVERAGE || coverage > MAX_COVERAGE) return null;

    // Blur the mask before upscaling so edges feather instead of stair-stepping.
    // sharp may promote the single-channel mask to 3-channel sRGB during the
    // resize, so stride by the channel count it reports rather than assuming 1.
    const scaled = await sharp(mask, { raw: { width: sw, height: sh, channels: 1 } })
      .blur(1.2)
      .resize(width, height, { kernel: "cubic" })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const stride = scaled.info.channels;

    // Apply the mask by compositing it as an alpha layer. joinChannel() looks
    // like the obvious call here but does NOT mark the joined band as alpha —
    // it yields a 3-channel, fully opaque image — whereas `dest-in` multiplies
    // the destination's alpha by the mask's, which is what we want.
    const pixels = width * height;
    const maskRgba = Buffer.alloc(pixels * 4);
    for (let i = 0; i < pixels; i++) maskRgba[i * 4 + 3] = scaled.data[i * stride];
    const maskPng = await sharp(maskRgba, {
      raw: { width, height, channels: 4 },
    })
      .png()
      .toBuffer();

    const png = await source
      .clone()
      .ensureAlpha()
      .composite([{ input: maskPng, blend: "dest-in" }])
      .png({ compressionLevel: 9 })
      .toBuffer();

    return { png, coverage, strategy: "floodfill" };
  },
};

const STRATEGIES: Record<string, CutoutStrategy> = {
  model: modelStrategy,
  floodfill: floodFillStrategy,
};

export interface CutoutOptions {
  /**
   * Force one strategy regardless of CLOTHER_CUTOUT.
   *
   * The caller that matters is the queue's in-process fallback. The matting
   * model is isolated in a worker process precisely because ~149MB of weights
   * does not fit alongside the server — but the fallback that runs when that
   * worker fails used to call this function with no override, which re-read
   * CLOTHER_CUTOUT, saw "auto", and loaded the very same model INSIDE the
   * server. The worker was killed for being too big and the fallback then
   * made the server too big. Passing "floodfill" is what makes the isolation
   * real rather than decorative.
   */
  strategy?: string;
}

/**
 * Runs the configured strategy. Returns null when no clean cut was found —
 * callers fall back to the original photo rather than showing a mangled one.
 * Set `CLOTHER_CUTOUT=none` to disable, or name a strategy to force it.
 */
export async function cutout(
  input: Buffer,
  options: CutoutOptions = {},
): Promise<CutoutResult | null> {
  // Default "none", not "auto". The model OOM-killed the production container
  // on every upload, so this stays off unless someone deliberately asks for it.
  const configured = (process.env.CLOTHER_CUTOUT ?? "none").trim().toLowerCase();
  if (configured === "none" || configured === "off" || configured === "") return null;

  // An explicit strategy wins over the environment. It is a deliberate choice
  // by a caller that knows something the variable does not — see CutoutOptions.
  const forced = options.strategy?.trim().toLowerCase();
  if (forced) {
    const strategy = STRATEGIES[forced];
    if (!strategy) return null;
    if (!strategy.isAvailable()) return null;
    try {
      return await strategy.run(input);
    } catch (err) {
      console.warn(`[cutout] ${strategy.name} failed:`, err);
      return null;
    }
  }

  // `auto` tries the model first and falls back to the flood fill, which still
  // does well on the plain background the model is overkill for — and is the
  // only option when the optional dependency is absent.
  const order =
    configured === "auto"
      ? [modelStrategy, floodFillStrategy]
      : [STRATEGIES[configured] ?? floodFillStrategy];

  for (const strategy of order) {
    if (!strategy.isAvailable()) continue;
    try {
      const result = await strategy.run(input);
      if (result) return result;
    } catch (err) {
      console.warn(`[cutout] ${strategy.name} failed:`, err);
    }
  }
  return null;
}
