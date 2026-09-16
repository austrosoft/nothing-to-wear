import { fail, handleError } from "@/lib/api";
import { readVariant, type Variant } from "@/lib/storage/images";
import { ensureCutout } from "@/lib/vision/queue";

export const runtime = "nodejs";

const VARIANTS = new Set<Variant>(["full", "thumb", "cutout"]);

/** What each variant is actually encoded as on disk. */
const CONTENT_TYPE: Record<Variant, string> = {
  full: "image/webp",
  thumb: "image/webp",
  cutout: "image/png",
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
    // asked for — the fallback below serves a different format than requested.
    let served: Variant = variant;

    // Cutouts are made off the upload path, so the first request for one may
    // arrive before it exists. Start it, serve the full photo meanwhile, and
    // let the caller ask again — an image that is merely not ready yet must not
    // look like a missing one.
    if (!bytes && variant === "cutout") {
      void ensureCutout(id);
      bytes = await readVariant(id, "full");
      served = "full";
    }
    if (!bytes) return fail("Image not found", 404);

    const notReady = variant === "cutout" && served !== "cutout";

    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": CONTENT_TYPE[served],
        /*
         * A rendition is immutable once written, but a cutout that does not
         * exist yet is not — caching the stand-in for a year would freeze the
         * background pass out of ever being seen. Tell the caller to come back.
         */
        "Cache-Control": notReady
          ? "no-store, must-revalidate"
          : "public, max-age=31536000, immutable",
        // Lets a client poll for the real cutout without decoding the body.
        "X-Clother-Variant": served,
      },
    });
  } catch (err) {
    return handleError(err);
  }
}
