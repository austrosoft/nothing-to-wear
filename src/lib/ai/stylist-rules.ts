import type { Item } from "@/lib/items/repo";
import {
  CATEGORY_TO_SLOT,
  DEFAULT_WEAR_TYPE,
  wearTypesFor,
  WEAR_TYPE_LABELS,
  type Category,
  type OutfitSlot,
  type WearFilter,
  type WearType,
} from "@/lib/taxonomy";

/**
 * HER RULES FOR ONE REQUEST — the Work / Non-work filter and her Keep / Not
 * this / "What was off?" — in one place, so the classic stylist and the alpha
 * import the same implementation rather than growing two.
 *
 * The filter is the stylist's first HARD filter, and that does not contradict
 * "weights, never filters" in `selectCandidates`: that rule is about what the
 * app INFERS from a request. This is a rule she STATES — "use Zadig and
 * Voltaire only, that is my work clothes" — and a work outfit with a non-work
 * piece in it is wrong. Work admits work + anytime, Non-work admits non_work +
 * anytime. An untouched garment is the app's Anytime (migration 019), so it is
 * in every look until she says otherwise.
 *
 * Apply it BEFORE any candidate selection, so no wildcard reserve can bring an
 * excluded piece back, and pass `forbidden` / `kept` to the answer's
 * validation, so an answer that names one anyway is rejected whole.
 */
export interface HerRulesInput {
  wear?: WearFilter;
  /** Must appear in every look from now on. */
  keep?: string[];
  /** Removed from the catalogue for the rest of the request. */
  reject?: string[];
  /** "What was off?" — said to the model as her critique. */
  note?: string;
}

export interface HerRules {
  wear: WearFilter;
  /** Wear types the filter admits, or null for Any. */
  admitted: readonly WearType[] | null;
  /** The garments the model may be shown. */
  pool: Item[];
  /** Everything she ruled out: an answer naming one is rejected whole. */
  forbidden: Set<string>;
  /** Slots the filter left empty — said to her, never invented around. */
  wearGaps: OutfitSlot[];
  /** Kept garments still in the pool, in the order she kept them. */
  kept: Item[];
  rejectIds: Set<string>;
  /** Whether she has said anything about earlier looks for this brief. */
  critiqued: boolean;
}

export function applyHerRules(owned: Item[], input: HerRulesInput): HerRules {
  const wear: WearFilter = input.wear ?? "any";
  const admitted = wearTypesFor(wear);
  const rejectIds = new Set(input.reject ?? []);
  const pool = owned.filter(
    (item) =>
      !rejectIds.has(item.id) &&
      (!admitted || admitted.includes((item.wearType ?? DEFAULT_WEAR_TYPE) as WearType)),
  );
  const inPool = new Set(pool.map((i) => i.id));
  const forbidden = new Set(owned.filter((i) => !inPool.has(i.id)).map((i) => i.id));
  const kept = (input.keep ?? [])
    .map((id) => pool.find((i) => i.id === id))
    .filter((i): i is Item => Boolean(i));
  return {
    wear,
    admitted,
    pool,
    forbidden,
    wearGaps: admitted ? wearGapsFor(pool) : [],
    kept,
    rejectIds,
    critiqued: kept.length > 0 || rejectIds.size > 0 || Boolean(input.note?.trim()),
  };
}

/** Counts only: no garment names, no note text. */
export function logCritique(keep: number, reject: number, note: string | undefined): void {
  console.log(`[style] rerun keep=${keep} reject=${reject} note=${note?.trim() ? "yes" : "no"}`);
}

/** The slots a filtered closet must be able to fill, and how it can. */
export function wearGapsFor(pool: Item[]): OutfitSlot[] {
  const has = new Set(pool.map((i) => CATEGORY_TO_SLOT[i.category as Category]));
  const gaps: OutfitSlot[] = [];
  // A dress covers top and bottom, so they are only a gap without one.
  if (!has.has("dress")) {
    if (!has.has("top")) gaps.push("top");
    if (!has.has("bottom")) gaps.push("bottom");
  }
  if (!has.has("shoes")) gaps.push("shoes");
  return gaps;
}

/**
 * What she said about earlier looks, under its own heading so it cannot be
 * mistaken for the request itself. Kept pieces are named (they are in the
 * catalogue); rejected ones are not — they have been removed, and naming what
 * is gone invites the model to reach for it.
 */
export function serialiseCritique(keep: Item[], note: string | undefined): string {
  const lines: string[] = [];
  if (keep.length) {
    lines.push(
      `She KEPT these from an earlier look. Every outfit you propose must include all of them:\n${keep
        .map((i) => `- ${i.id}: ${i.name}`)
        .join("\n")}`,
    );
  }
  if (note?.trim()) {
    lines.push(`What she said was off about the earlier looks: "${note.trim()}"`);
  }
  if (!lines.length) return "";
  return `\n\nHer feedback on the looks already shown for this request (this is her critique, not a new request):\n\n${lines.join("\n\n")}`;
}

/** The filter, said to the model so it does not wonder where half the closet went. */
export function serialiseWear(wear: WearFilter): string {
  const admitted = wearTypesFor(wear);
  if (!admitted) return "";
  return `This is for ${WEAR_TYPE_LABELS[wear as WearType].toUpperCase()}. The catalogue below has been limited to garments she has tagged ${admitted
    .map((w) => WEAR_TYPE_LABELS[w])
    .join(" or ")}; use nothing else.\n\n`;
}
