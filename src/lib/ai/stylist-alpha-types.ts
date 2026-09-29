/**
 * The alpha stylist's shapes and fixed vocabularies. CLIENT-SAFE: imports
 * nothing that touches the database or the SDK, for the same reason
 * `depths.ts` does — the screen needs these names and `stylist-alpha.ts` pulls
 * in the whole server.
 */
import type { BoardItem } from "@/lib/render/types";
import {
  WEAR_FILTER_LABELS,
  WEAR_FILTERS,
  type OutfitSlot,
  type WearCounts,
  type WearFilter,
} from "@/lib/taxonomy";

/** Round 1's spread, from close to what she wears to a real risk. */
export const ALPHA_LEVELS = ["familiar", "stretch", "wild"] as const;
export type AlphaLevel = (typeof ALPHA_LEVELS)[number];
export const LEVEL_LABELS: Record<AlphaLevel, string> = {
  /* alpha-05: the ids stay familiar/stretch/wild so stylist_events and the
     history stay comparable; the WORDS describe the look, not her history.
     "Familiar" claimed to know what she wears from one saved outfit. */
  familiar: "Safe",
  stretch: "Bolder",
  wild: "Wild card",
};

/**
 * The Work / Non-work hard filter (stylist-05). The vocabulary is taxonomy's
 * and the rule is `applyHerRules` in stylist-rules.ts — one implementation,
 * shared with classic.
 */
export const WEAR_CHOICES = WEAR_FILTERS;
export type WearChoice = WearFilter;
export const WEAR_CHOICE_LABELS: Record<WearChoice, string> = WEAR_FILTER_LABELS;

/**
 * Nudges on the whole look. Each is offered only when her closet — after the
 * wear filter and everything she has said no to — can actually deliver it:
 * "a dead chip wastes one of her five rounds".
 */
export const NUDGES = [
  "bolder",
  "less_formal",
  "more_formal",
  "swap_shoes",
  "add_layer",
  "warmer",
  "lighter",
] as const;
export type NudgeId = (typeof NUDGES)[number];
export const NUDGE_LABELS: Record<NudgeId, string> = {
  bolder: "Bolder",
  less_formal: "Less formal",
  more_formal: "More formal",
  swap_shoes: "Swap the shoes",
  add_layer: "Add a layer",
  warmer: "Warmer",
  lighter: "Lighter",
};

/** Why a round missed. Fixed chips; the free-text note sits beside them. */
export const REASONS = [
  "too_safe",
  "too_much",
  "wrong_vibe",
  "too_formal",
  "too_casual",
  "too_warm",
  "colours",
] as const;
export type ReasonId = (typeof REASONS)[number];
export const REASON_LABELS: Record<ReasonId, string> = {
  too_safe: "Too safe",
  too_much: "Too much",
  wrong_vibe: "Wrong vibe",
  too_formal: "Too formal",
  too_casual: "Too casual",
  too_warm: "Too warm",
  colours: "Colours",
};

/**
 * One thing she said this session. The memory row shows every one of these
 * and every round is sent all of them — not just the last.
 *
 * `keep`, `reject`, `no_colour` and `no_category` are enforced IN CODE; the
 * rest are asks the model weighs, and when one gives way the look says so.
 * "No" lasts this session only: nothing here is ever written down.
 */
export type MemoryEntry =
  | { kind: "keep"; value: string; label: string }
  | { kind: "reject"; value: string; label: string }
  | { kind: "no_colour"; value: string; label: string }
  | { kind: "no_category"; value: string; label: string }
  | { kind: "reason"; value: ReasonId; label: string }
  | { kind: "nudge"; value: NudgeId; label: string }
  | { kind: "note"; value: string; label: string }
  /** "Something new" on a look: the whole SET missed, value = its signature.
   *  Not a reject of each piece — the trousers may be right with another top. */
  | { kind: "miss"; value: string; label: string };

/** A piece, with the tags its "Not this, because…" chips are built from. */
export interface AlphaPiece extends BoardItem {
  category: string;
  subcategory: string | null;
  colour: string | null;
  formality: number;
  warmth: number;
}

export interface AlphaLook {
  level: AlphaLevel | null;
  name: string;
  why: string;
  /** Which of her asks gave way, in one sentence, or null. */
  gaveWay: string | null;
  pieces: AlphaPiece[];
  /** No saved outfit has ever held these main pieces together. */
  newPairing: boolean;
  /** Up to four, each one the closet can satisfy. */
  nudges: NudgeId[];
}

export interface AlphaAnswer {
  looks: AlphaLook[];
  shortfall: string | null;
  /** Measured, for the next button's label. */
  ms: number;
  /** Nothing new was left to show. */
  exhausted: boolean;
  /** Slots the wear filter left empty — said to her, never invented around. */
  wearGaps: OutfitSlot[];
}

/** What the page hands the alpha on load. */
export interface AlphaBoot {
  /** Measured on this server, rounded UP. */
  spreadSeconds: number;
  roundSeconds: number;
  /** What each wear chip admits, for its count. */
  wearCounts: WearCounts;
}

/** The same set of garments is the same look, whatever order they came in. */
export function lookSignature(pieces: { itemId: string }[]): string {
  return pieces
    .map((p) => p.itemId)
    .sort()
    .join("+");
}
