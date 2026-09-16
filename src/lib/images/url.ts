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

/** What is kept on disk per photo. `original` is the untouched upload. */
export type Variant = "full" | "thumb" | "cutout" | "original";

/**
 * URL for a stored rendition. Asking for `cutout` is always safe — the route
 * falls back to the full photo when no clean cut was produced.
 */
export function imageUrl(id: string, variant: Variant = "full") {
  return `/api/images/${id}?v=${variant}`;
}
