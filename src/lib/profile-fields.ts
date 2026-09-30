/**
 * The person-shaped fields, CLIENT-SAFE AND IMPORTING NOTHING.
 *
 * The settings card is a `"use client"` component — the app's rule is that all
 * text is typed on a screen of its own, which means `LongText`, which means a
 * client component — and it needs to name the two values and their labels.
 * `profile.ts` pulls in the database, so importing the union from there fails
 * the build with `Can't resolve 'fs'`, and only `next build` catches it.
 *
 * Same split, and same reason, as `lib/images/url.ts` and `lib/session-cookie.ts`.
 */
export type StyleFor = "men" | "women";

export const STYLE_FOR: readonly StyleFor[] = ["men", "women"] as const;

export const STYLE_FOR_LABELS: Record<StyleFor, string> = {
  men: "Menswear",
  women: "Womenswear",
};

/**
 * NOT in taxonomy.ts, and the reason is the same as the wear-note chips':
 * that module is the closed vocabulary the CLOTHES are described with —
 * categories, seasons, slots — read by UI filters, prompts and validation
 * alike. This is one fact about a person, used in one place. Putting it there
 * would make "which vocabulary the stylist writes in" look like an attribute
 * of a garment.
 */
export function isStyleFor(value: unknown): value is StyleFor {
  return value === "men" || value === "women";
}

export interface Dislike {
  id: string;
  text: string;
}

export interface StyleProfile {
  styleFor: StyleFor | null;
  aboutMe: string | null;
  dislikes: Dislike[];
}
