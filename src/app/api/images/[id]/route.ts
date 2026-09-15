import { fail, handleError } from "@/lib/api";
import { readVariant, type Variant } from "@/lib/storage/images";

export const runtime = "nodejs";

const VARIANTS = new Set<Variant>(["full", "thumb", "cutout"]);

/** Serves a stored rendition. `?v=thumb|full|cutout`, default `full`. */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const requested = new URL(request.url).searchParams.get("v") ?? "full";
    const variant = (VARIANTS.has(requested as Variant) ? requested : "full") as Variant;

    let bytes = await readVariant(id, variant);
    // A cutout is only generated when the cut looked clean — fall back rather
    // than 404 so callers can always ask for one.
    if (!bytes && variant === "cutout") bytes = await readVariant(id, "full");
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
