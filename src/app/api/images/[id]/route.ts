import { fail, handleError } from "@/lib/api";
import { buildCardRendition, readVariant, type Variant } from "@/lib/storage/images";
import { ensureCutout } from "@/lib/vision/queue";

export const runtime = "nodejs";

const VARIANTS = new Set<Variant>(["full", "thumb", "cutout", "card"]);

/** What each variant is actually encoded as on disk. */
const CONTENT_TYPE: Record<Variant, string> = {
  full: "image/webp",
  thumb: "image/webp",
  cutout: "image/png",
  card: "image/webp",
  original: "application/octet-stream",
};

/** Serves a stored rendition. `?v=thumb|full|cutout`, default `full`. */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const requested = new URL(request.url).searchParams.get("v") ?? "full";
    const variant = (VARIANTS.has(requested as Variant) ? requested : "full") as Variant;

    let bytes = await readVariant(id, variant);
    // The type must describe the bytes being sent, not the variant that was
    // asked for — the fallbacks below serve a different format than requested.
    let served: Variant = variant;

    // A card is derived from the cutout the first time it is asked for, so
    // photos already in the closet get one without a backfill.
    if (!bytes && variant === "card") {
      bytes = await buildCardRendition(id);
      if (bytes) served = "card";
    }

    /*
     * Cutouts are made off the upload path, so the first request may arrive
     * before one exists. Start it and serve something meanwhile — an image that
     * is merely not ready yet must not look like a missing one.
     *
     * The stand-in is `thumb`, not `full`. It used to be `full`, which meant a
     * closet of photos without cutouts yet pulled a full-size rendition per
     * card, uncached, on every single visit. The stand-in exists to avoid a
     * hole in the grid, so it should be the cheapest thing that fills one.
     */
    if (!bytes && (variant === "cutout" || variant === "card")) {
      void ensureCutout(id);
      bytes = await readVariant(id, "thumb");
      served = "thumb";
      if (!bytes) {
        bytes = await readVariant(id, "full");
        served = "full";
      }
    }
    if (!bytes) return fail("Image not found", 404);

    const notReady = (variant === "cutout" || variant === "card") && served !== variant;

    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": CONTENT_TYPE[served],
        /*
         * A rendition is immutable once written, but a cutout that does not
         * exist yet is not — caching the stand-in for a year would freeze the
         * background pass out of ever being seen. Tell the caller to come back.
         */
        /*
         * A rendition is immutable once written, but a stand-in served while
         * the cutout is still being made is not — caching that for a year would
         * freeze the background pass out of ever being seen.
         *
         * `no-store` was too harsh: it made every navigation re-fetch every
         * pending card. A few seconds is long enough to survive a tab switch
         * and short enough that the real cutout appears promptly.
         */
        "Cache-Control": notReady
          ? "public, max-age=5, must-revalidate"
          : "public, max-age=31536000, immutable",
        // Lets a client poll for the real cutout without decoding the body.
        "X-Clother-Variant": served,
      },
    });
  } catch (err) {
    return handleError(err);
  }
}
