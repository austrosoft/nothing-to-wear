/**
 * The outfits beta's data shapes, search and filters. CLIENT-SAFE: the page
 * loads every active look once (lib/outfits/beta-data.ts, server) and this
 * module narrows them in the browser, so typing never waits on a request.
 */
import {
  CATEGORIES,
  CATEGORY_LABELS,
  DEFAULT_WEAR_TYPE,
  categoryAsksWarmth,
  type Category,
  type OutfitSlot,
  type WearType,
} from "@/lib/taxonomy";
import { exactMatch, normalize, resolveBrand, textScore } from "./fuzzy";

export interface BetaPiece {
  itemId: string;
  name: string;
  brand: string | null;
  category: Category;
  /** Where the look puts it — what the flat-lay is laid out by. */
  slot: OutfitSlot;
  /** Worn open over the rest — the flat-lay draws it beside, like a jacket. */
  layer: boolean;
  warmth: number;
  /** Work only / Anytime / Not for work — what the "For" filter reads. */
  wearType?: WearType | null;
  imageId: string | null;
}

export interface BetaLook {
  id: string;
  name: string;
  source: string;
  wearCount: number;
  lastWornAt: number | null;
  createdAt: number;
  pieces: BetaPiece[];
  /** Her wear notes on this look — searchable, never shown on the card. */
  notes: string[];
  /**
   * What she asked the stylist for ("something cute for brunch") — the
   * look's `occasion`. Searchable, because "the one I had for a cute day" is
   * how she remembers a look. Null on looks built by hand.
   */
  asked: string | null;
  suitcaseIds: string[];
  /** The kept "on you" preview of exactly these pieces (026), or null. */
  previewImageId: string | null;
}

export interface BetaSuitcase {
  id: string;
  name: string;
  /** Active looks only, like every list in the beta. */
  lookCount: number;
  /** Up to four piece images for the cover. */
  cover: string[];
}

export const WORN_FILTERS = ["any", "worn", "never"] as const;
export type WornFilter = (typeof WORN_FILTERS)[number];
export const WORN_LABELS: Record<WornFilter, string> = {
  any: "Any",
  worn: "Worn before",
  never: "Never worn",
};

/**
 * What a look is FOR, the stylist's own three: Anything · Work · Not work.
 * Dominik: "Work and then everything else... exclude work, or everything."
 *
 * Same rule as the stylist's hard filter, so the two never disagree: a Work
 * look is one where every piece may go to work (Work only or Anytime); a Not
 * work look has no Work-only piece. An all-Anytime look is in both.
 */
export const FOR_FILTERS = ["any", "work", "not_work"] as const;
export type ForFilter = (typeof FOR_FILTERS)[number];
export const FOR_LABELS: Record<ForFilter, string> = {
  any: "Anything",
  work: "Work",
  not_work: "Not work",
};

export interface BetaFilters {
  brands: string[];
  categories: Category[];
  worn: WornFilter;
  warmth: number[];
  for: ForFilter;
}

export const NO_FILTERS: BetaFilters = { brands: [], categories: [], worn: "any", warmth: [], for: "any" };

export function filtersActive(f: BetaFilters): boolean {
  return (
    f.brands.length > 0 || f.categories.length > 0 || f.worn !== "any" || f.warmth.length > 0 || f.for !== "any"
  );
}

/** A piece's tag, with the app's default for one that predates the column. */
const wearOf = (p: BetaPiece): WearType => p.wearType ?? DEFAULT_WEAR_TYPE;

export function lookFits(look: BetaLook, f: ForFilter): boolean {
  if (f === "any") return true;
  if (!look.pieces.length) return false;
  return f === "work"
    ? look.pieces.every((p) => wearOf(p) !== "non_work")
    : look.pieces.every((p) => wearOf(p) !== "work");
}

/**
 * A look's warmth is its WARMEST piece among the categories that are asked
 * about warmth (tops, outerwear, dresses…). A coat makes a look warm; a pair
 * of jeans carrying the column's default 3 should not decide it. A look made
 * only of fit-less categories falls back to every piece.
 */
export function lookWarmth(look: BetaLook): number | null {
  const asked = look.pieces.filter((p) => categoryAsksWarmth(p.category));
  const pool = asked.length ? asked : look.pieces;
  if (!pool.length) return null;
  return Math.max(...pool.map((p) => p.warmth));
}

/** Brand names as she wrote them, most-used first, one spelling per brand. */
export function brandsIn(looks: readonly BetaLook[]): { brand: string; looks: number }[] {
  const byKey = new Map<string, { brand: string; looks: Set<string> }>();
  for (const look of looks) {
    for (const piece of look.pieces) {
      const brand = piece.brand?.trim();
      if (!brand) continue;
      const key = normalize(brand);
      const entry = byKey.get(key) ?? { brand, looks: new Set<string>() };
      entry.looks.add(look.id);
      byKey.set(key, entry);
    }
  }
  return [...byKey.values()]
    .map((e) => ({ brand: e.brand, looks: e.looks.size }))
    .sort((a, b) => b.looks - a.looks || a.brand.localeCompare(b.brand));
}

/** The categories present in these looks, in taxonomy order, with counts. */
export function categoriesIn(looks: readonly BetaLook[]): { category: Category; label: string; looks: number }[] {
  return CATEGORIES.map((category) => ({
    category,
    label: CATEGORY_LABELS[category],
    looks: looks.filter((l) => l.pieces.some((p) => p.category === category)).length,
  })).filter((c) => c.looks > 0);
}

const sameBrand = (a: string | null, b: string) => Boolean(a) && normalize(a!) === normalize(b);

export function passesFilters(look: BetaLook, f: BetaFilters): boolean {
  if (f.brands.length && !look.pieces.some((p) => f.brands.some((b) => sameBrand(p.brand, b)))) return false;
  if (f.categories.length && !look.pieces.some((p) => f.categories.includes(p.category))) return false;
  if (!lookFits(look, f.for)) return false;
  if (f.worn === "worn" && look.wearCount === 0) return false;
  if (f.worn === "never" && look.wearCount > 0) return false;
  if (f.warmth.length) {
    const w = lookWarmth(look);
    if (w === null || !f.warmth.includes(w)) return false;
  }
  return true;
}

export interface SearchHit {
  look: BetaLook;
  score: number;
  /** Pieces to outline: the ones whose name or brand matched. */
  matched: string[];
}

export interface SearchResult {
  hits: SearchHit[];
  /** Set when the query was read as a brand ("zadg" → Zadig & Voltaire). */
  brand: string | null;
}

/**
 * Search over the outfit's name, its pieces' names and brands, what she asked
 * the stylist for, and her wear notes.
 *
 * `exact` is the "search exactly 'zadg'" escape hatch: a literal substring,
 * no brand guess and no typo allowance, for the day the guess is wrong.
 */
export function searchLooks(
  looks: readonly BetaLook[],
  query: string,
  options: { exact?: boolean } = {},
): SearchResult {
  const q = query.trim();
  if (!normalize(q)) return { hits: looks.map((look) => ({ look, score: 1, matched: [] })), brand: null };

  if (options.exact) {
    const hits: SearchHit[] = [];
    for (const look of looks) {
      const matched = look.pieces
        .filter((p) => exactMatch(q, p.name) || (p.brand && exactMatch(q, p.brand)))
        .map((p) => p.itemId);
      const any =
        matched.length > 0 ||
        exactMatch(q, look.name) ||
        (look.asked !== null && exactMatch(q, look.asked)) ||
        look.notes.some((n) => exactMatch(q, n));
      if (any) hits.push({ look, score: 1, matched });
    }
    return { hits, brand: null };
  }

  const brand = resolveBrand(
    q,
    brandsIn(looks).map((b) => b.brand),
  );
  if (brand) {
    const hits = looks
      .map((look) => ({
        look,
        score: 1,
        matched: look.pieces.filter((p) => sameBrand(p.brand, brand)).map((p) => p.itemId),
      }))
      .filter((h) => h.matched.length > 0);
    return { hits, brand };
  }

  const hits: SearchHit[] = [];
  for (const look of looks) {
    const matched: string[] = [];
    let best = textScore(q, look.name);
    for (const piece of look.pieces) {
      const s = Math.max(textScore(q, piece.name), piece.brand ? textScore(q, piece.brand) : 0);
      if (s > 0) matched.push(piece.itemId);
      best = Math.max(best, s);
    }
    if (look.asked) best = Math.max(best, textScore(q, look.asked));
    for (const note of look.notes) best = Math.max(best, textScore(q, note));
    if (best > 0) hits.push({ look, score: best, matched });
  }
  // Best first; the list's own order (newest) breaks ties.
  hits.sort((a, b) => b.score - a.score);
  return { hits, brand: null };
}

/** "28 Sep" — short, because it sits in a meta line beside counts. */
export function shortDate(seconds: number): string {
  return new Date(seconds * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** "4 pieces · Worn 3× · 28 Sep", or "· Never worn". */
export function lookMeta(look: Pick<BetaLook, "pieces" | "wearCount" | "lastWornAt">): string {
  const n = look.pieces.length;
  const parts = [`${n} ${n === 1 ? "piece" : "pieces"}`];
  if (look.wearCount > 0) {
    parts.push(look.wearCount === 1 ? "Worn once" : `Worn ${look.wearCount}×`);
    if (look.lastWornAt) parts.push(shortDate(look.lastWornAt));
  } else {
    parts.push("Never worn");
  }
  return parts.join(" · ");
}
