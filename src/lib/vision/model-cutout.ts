/**
 * Matting-model cutout.
 *
 * The flood fill assumes the background is one colour reachable from the edge.
 * A wardrobe is photographed on rugs, beds and wooden floors, where that is
 * simply false — measured on a patterned rug the fill was 27 points out and
 * kept half the floor, and on a cream garment it deleted the garment and kept
 * the rug while reporting a plausible score. A colour-clustering replacement
 * was tried and was no better. This is not a problem heuristics solve.
 *
 * A segmentation model does solve it: on a real photo of a navy sweater on a
 * patterned rug it removed the floor completely, kept the hanger, and took
 * ~3.4s on CPU.
 *
 * The dependency is loaded lazily and is not required for the app to run. If it
 * is absent the strategy reports itself unavailable and the pipeline falls back
 * — so removing it, or swapping it for an ONNX runtime with differently
 * licensed weights, touches this file only.
 *
 * LICENCE: @imgly/background-removal-node is AGPL-3.0. That is fine for
 * personal use, including running it on your own machine or a server only you
 * use. Serving this app to other people over a network would oblige you to
 * offer them the whole application's source under the AGPL. If this app is ever
 * shared or hosted publicly, replace this strategy with an MIT/Apache stack
 * (onnxruntime-node plus U²-Net or ISNet weights) rather than shipping it.
 */
import sharp from "sharp";
import type { CutoutResult, CutoutStrategy } from "./cutout";

type RemoveBackground = (
  source: Blob,
  config?: { output?: { format?: string } },
) => Promise<Blob>;

let loader: Promise<RemoveBackground | null> | undefined;

let warned = false;

/** Resolves the optional dependency once; null when it is not installed. */
function load(): Promise<RemoveBackground | null> {
  // Fires when the licence question becomes live rather than in a document
  // nobody rereads. Development is silent; a production build is not.
  if (!warned && process.env.NODE_ENV === "production") {
    warned = true;
    // console.log, not console.warn: warn goes to stderr, and the platform
    // classifies stderr as error severity — so a licensing notice became the
    // loudest red line in production logs, on every upload.
    console.log(
      "[cutout] @imgly/background-removal-node is AGPL-3.0 and this is a " +
        "production build. Serving this app to anyone but yourself obliges you " +
        "to offer them this whole app's source under the AGPL. See LICENSING.md " +
        "— swapping it is a one-file change.",
    );
  }

  /*
   * `turbopackOptional` is what makes "optional" true rather than aspirational.
   * A bundler resolves a dynamic import's specifier at BUILD time, so without
   * this the whole app fails to compile when the package is absent — the
   * try/catch below never runs, because there is no runtime to run it in. The
   * comment suppresses the build error and lets the import throw at runtime,
   * which is what the catch is for.
   *
   * This matters beyond tidiness: removing this AGPL-3.0 package is the
   * documented first step before hosting this app for anyone else, and that
   * removal has to leave a working app rather than a broken build.
   */
  loader ??= import(/* turbopackOptional: true */ "@imgly/background-removal-node")
    .then((m) => m.removeBackground as RemoveBackground)
    .catch(() => null);
  return loader;
}

export const modelStrategy: CutoutStrategy = {
  name: "model",

  // Availability cannot be resolved synchronously for a lazily imported
  // module, so this reports true and run() returns null if it is missing.
  isAvailable: () => true,

  async run(input: Buffer): Promise<CutoutResult | null> {
    const removeBackground = await load();
    if (!removeBackground) return null;

    // Orient before the model sees it, so the cutout matches the renditions.
    const oriented = await sharp(input, { failOn: "none" }).autoOrient().jpeg({ quality: 95 }).toBuffer();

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
    const coverage = 1 - kept / (info.width * info.height);

    return { png, coverage, strategy: "model" };
  },
};
