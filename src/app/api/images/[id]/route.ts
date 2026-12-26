import { fail, handleError } from "@/lib/api";
import { accountOwnsImage, buildCardRendition, readVariant, type Variant } from "@/lib/storage/images";
import { ensureCutout } from "@/lib/vision/queue";
import { currentAccountId } from "@/lib/accounts";

export const runtime = "nodejs";

const VARIANTS = new Set<Variant>(["full", "thumb", "cutout", "chip", "card", "detail"]);

/** What each variant is actually encoded as on disk. */
const CONTENT_TYPE: Record<Variant, string> = {
  full: "image/webp",
  thumb: "image/webp",
  cutout: "image/png",
  chip: "image/webp",
  card: "image/webp",
  detail: "image/webp",
  original: "application/octet-stream",
};

/** Serves a stored rendition. `?v=thumb|full|cutout`, default `full`. */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;

    /*
     * OWNERSHIP FIRST, BEFORE A SINGLE BYTE IS READ.
     *
     * This route used to serve any id to any caller, which was fine while one
     * household had the only closet. It is the isolation hole with teeth now:
     * image ids are printed in the HTML of every closet page, so guessing was
     * never even required — reading someone else's page source was enough.
     *
     * 404 rather than 403 for an image belonging to somebody else, and the same
     * 404 for one that does not exist. A 403 would confirm the id is real,
     * which is the one bit of information this check exists to withhold.
     */
    if (!(await accountOwnsImage(id, await currentAccountId()))) {
      return fail("No such image", 404);
    }

    const requested = new URL(request.url).searchParams.get("v") ?? "full";
    const variant = (VARIANTS.has(requested as Variant) ? requested : "full") as Variant;

    let bytes = await readVariant(id, variant);
    // The type must describe the bytes being sent, not the variant that was
    // asked for — the fallbacks below serve a different format than requested.
    let served: Variant = variant;

    // A card is derived from the cutout the first time it is asked for, so
    // photos already in the closet get one without a backfill.
    if (!bytes && (variant === "chip" || variant === "card" || variant === "detail")) {
      bytes = await buildCardRendition(id, variant);
      if (bytes) served = variant;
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
    if (!bytes && variant !== "full" && variant !== "thumb" && variant !== "original") {
      void ensureCutout(id);
      // A detail view is large, so its stand-in is the full rendition; a grid
      // cell is small, so its stand-in is the thumb. Both are cheap relative to
      // the full-resolution cutout that used to be served here.
      const standIn: Variant = variant === "detail" ? "full" : "thumb";
      bytes = await readVariant(id, standIn);
      served = standIn;
      if (!bytes) {
        bytes = await readVariant(id, "full");
        served = "full";
      }
    }
    if (!bytes) return fail("Image not found", 404);

    const notReady =
      variant !== "full" && variant !== "thumb" && variant !== "original" && served !== variant;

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
        // PRIVATE, never public (sec-02): these are her wardrobe and her
        // full-body try-on photo, behind a session. `public` let any shared
        // cache between her phone and Railway keep a copy for a year.
        "Cache-Control": notReady
          ? "private, max-age=5, must-revalidate"
          : "private, max-age=31536000, immutable",
        // Lets a client poll for the real cutout without decoding the body.
        "X-Clother-Variant": served,
      },
    });
  } catch (err) {
    return handleError(err);
  }
}
