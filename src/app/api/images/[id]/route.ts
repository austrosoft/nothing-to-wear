import { fail, handleError } from "@/lib/api";
import { readVariant, type Variant } from "@/lib/storage/images";
import { ensureCutout } from "@/lib/vision/queue";

export const runtime = "nodejs";

const VARIANTS = new Set<Variant>(["full", "thumb", "cutout"]);

/** Serves a stored rendition. `?v=thumb|full|cutout`, default `full`. */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const requested = new URL(request.url).searchParams.get("v") ?? "full";
    const variant = (VARIANTS.has(requested as Variant) ? requested : "full") as Variant;

    let bytes = await readVariant(id, variant);

    // Cutouts are made off the upload path, so the first request for one may
    // arrive before it exists. Start it, serve the full photo meanwhile, and
    // let the caller ask again — an image that is merely not ready yet must not
    // look like a missing one.
    if (!bytes && variant === "cutout") {
      void ensureCutout(id);
      bytes = await readVariant(id, "full");
    }
    if (!bytes) return fail("Image not found", 404);

    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": variant === "cutout" ? "image/png" : "image/webp",
        // Renditions are immutable once written, and ids are unique per upload.
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  } catch (err) {
    return handleError(err);
  }
}
