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
export type Variant =
  | "full"
  | "thumb"
  | "cutout"
  | "chip"
  | "card"
  | "detail"
  | "original";

/**
 * Nothing in the UI should request `cutout` directly.
 *
 * The three cut sizes are picked from real measurements on the target phone at
 * devicePixelRatio 3, not from round numbers:
 *
 *   chip    <=64px boxes — the outfit piece list, draft strips.  64*3  = 192
 *   card    the closet grid cell. Screen is px-4 and the grid is
 *           grid-cols-2 gap-3, so (430-32-12)/2 = 193px, less p-1.5
 *           = 181px of image.                                    181*3 = 543
 *   detail  a full-bleed single image.                           430*3 = 1290
 *
 * One size cannot serve all three: 560 into a 56px chip is over three times
 * more than that box can show, and 360 into the grid cell is two thirds of what
 * it needs and looks soft on the device this app is designed for. Both of those
 * are failures, in opposite directions, and `scripts/perf.mjs` checks for both.
 *
 * `cutout` stays as the full-resolution source these are derived from, and as
 * what an export or a future try-on renderer wants — never as an <img> src.
 */

/**
 * URL for a stored rendition. Asking for `cutout` is always safe — the route
 * falls back to the full photo when no clean cut was produced.
 */
export function imageUrl(id: string, variant: Variant = "full") {
  return `/api/images/${id}?v=${variant}`;
}
