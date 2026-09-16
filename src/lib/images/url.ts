/**
 * Client-safe image helpers.
 *
 * Deliberately separate from `src/lib/storage/images.ts`: that module reads and
 * writes files through `sharp`, `node:fs` and the database, so importing it
 * from a `"use client"` component drags Node built-ins into the browser bundle
 * and the build fails with "Can't resolve 'fs'". Neither tsc nor eslint catches
 * that — only `next build` does.
 *
 * Anything a client component needs belongs here. `storage/images.ts`
 * re-exports these so existing server-side imports keep working.
 */

/**
 * What is kept on disk per photo. `original` is the untouched upload.
 *
 * `card` is the one to reach for in any grid. `cutout` is a PNG at the full
 * resolution of the source photo, because that is what preserves a clean alpha
 * edge for a board or a detail view — but a 12MP phone photo makes a cutout of
 * megabytes, and a closet grid was loading one per card into a box about 140px
 * wide. The download is the smaller half of the cost: decoding a 3024x4032 PNG
 * costs the phone's main thread tens of milliseconds per card, which is what
 * made scrolling and tapping feel choppy.
 *
 * `card` is the same cutout as WebP with alpha, sized for a grid cell.
 */
export type Variant = "full" | "thumb" | "cutout" | "card" | "detail" | "original";

/**
 * Nothing in the UI should request `cutout` directly.
 *
 * The phone is 430 CSS px wide, so even a full-bleed image never needs more
 * than about 1290 device pixels. `card` covers grids, boards and tiles;
 * `detail` covers a single large image. `cutout` stays as the full-resolution
 * source the others are derived from, and as what a future try-on renderer or
 * an export would want — not as something to put in an <img>.
 */

/**
 * URL for a stored rendition. Asking for `cutout` is always safe — the route
 * falls back to the full photo when no clean cut was produced.
 */
export function imageUrl(id: string, variant: Variant = "full") {
  return `/api/images/${id}?v=${variant}`;
}
