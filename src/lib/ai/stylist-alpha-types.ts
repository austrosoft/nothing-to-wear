/**
 * The alpha stylist's shapes and fixed vocabularies. CLIENT-SAFE: imports
 * nothing that touches the database or the SDK — the screen needs these
 * names and `stylist-alpha.ts` pulls in the whole server.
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
  familiar: "Familiar",
  stretch: "Stretch",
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
  /** One sentence of mood — the picture of wearing it (alpha-13). */
  vision: string;
  why: string;
  /** Which of her asks gave way, in one sentence, or null. */
  gaveWay: string | null;
  pieces: AlphaPiece[];
  /** No saved outfit has ever held these main pieces together. Never true
   *  on a verified-familiar look. */
  newPairing: boolean;
  /** A saved outfit shares at least two of its main pieces. Level-free, so it
   *  survives an adjusted round, which keeps the level it came from; the
   *  screen says "Familiar" only for level familiar AND this (alpha-05). */
  verifiedFamiliar: boolean;
  /** Up to four, each one the closet can satisfy. */
  nudges: NudgeId[];
  /**
   * layer-01: the set the words (name, vision, why, styleNotes) were last
   * written for, when the stylist restyled around a piece she added. The
   * words are shown after one of her changes only while this still matches
   * the pieces on screen.
   */
  styledSig?: string;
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
  /** Every "~Ns" on screen, from one source: the server's p75 per kind. */
  estimates?: { spread: number; round: number };
}

/** What the page hands the alpha on load. */
export interface AlphaBoot {
  /** Measured on this server, rounded UP. */
  spreadSeconds: number;
  roundSeconds: number;
  /** What each wear chip admits, for its count. */
  wearCounts: WearCounts;
  /**
   * complete-01: pieces she brought with her — from Mix & match's "Complete
   * this look" or a garment's "Style this piece". Already checked against her
   * OWNED, labelled garments on the server; they open the stylist as ordinary
   * keep entries, so every look is built around them.
   */
  keeps?: KeptPiece[];
}

/** A piece the stylist was opened with: enough to draw its chip. */
export interface KeptPiece {
  itemId: string;
  name: string;
  imageId: string | null;
  slot: OutfitSlot;
}

/**
 * complete-01. The request when she brought pieces and typed nothing: the
 * pieces ARE the brief. Only ever used while keeps from the link are in
 * place — an empty request with nothing kept is still not a request.
 */
export const COMPLETE_REQUEST = "Complete this look";

/** Most pieces one link can carry; the builder's board is eight slots. */
export const MAX_LINK_KEEPS = 8;

/** The one way to open the stylist around some pieces: `/stylist?keep=a,b`. */
export function stylistKeepHref(itemIds: readonly string[]): string {
  return `/stylist?keep=${itemIds.slice(0, MAX_LINK_KEEPS).map(encodeURIComponent).join(",")}`;
}

/** The memory entry a kept piece becomes — the same shape the Keep tap writes. */
export function keepEntry(piece: { itemId: string; name: string }): MemoryEntry {
  const short = piece.name.length > 28 ? `${piece.name.slice(0, 27).trimEnd()}…` : piece.name;
  return { kind: "keep", value: piece.itemId, label: `Keep: ${short}` };
}

/** The same set of garments is the same look, whatever order they came in. */
export function lookSignature(pieces: { itemId: string }[]): string {
  return pieces
    .map((p) => p.itemId)
    .sort()
    .join("+");
}

/* ------------------------------------------------------------------ *
 * What is new to her, and what is really familiar — computed, never guessed
 * ------------------------------------------------------------------ */

/** The pieces a pairing is judged on. Bags, shoes and jewellery do not make
 *  two outfits "the same kind of thing". */
export const CORE_SLOTS: ReadonlySet<OutfitSlot> = new Set(["top", "bottom", "dress", "outerwear"]);

/** Every unordered pair of main pieces in a look, as "a+b" with a < b. */
export function corePairs(pieces: { itemId: string; slot: OutfitSlot }[]): string[] {
  const core = pieces.filter((p) => CORE_SLOTS.has(p.slot)).map((p) => p.itemId).sort();
  const pairs: string[] = [];
  for (let i = 0; i < core.length; i++) for (let j = i + 1; j < core.length; j++) pairs.push(`${core[i]}+${core[j]}`);
  return pairs;
}

/** Some pair of main pieces here has never been saved together. */
export function isNewPairing(pieces: { itemId: string; slot: OutfitSlot }[], saved: ReadonlySet<string>): boolean {
  return corePairs(pieces).some((p) => !saved.has(p));
}

/**
 * The look shares at least two main pieces with an outfit she has saved (or
 * worn — a wearing is of a saved outfit). Dominik: "if there's nothing
 * familiar, how are you figuring out it is familiar?" The model's level is a
 * guess about the look; this is the evidence the word "Familiar" needs.
 * Two pieces in one saved outfit is exactly one saved pair, so it reads the
 * same pair data isNewPairing does.
 */
export function isVerifiedFamiliar(pieces: { itemId: string; slot: OutfitSlot }[], saved: ReadonlySet<string>): boolean {
  return corePairs(pieces).some((p) => saved.has(p));
}

/** The two flags a card carries. "Familiar" and "New pairing" never share a
 *  card: once a look is proven familiar, calling it new would contradict it. */
export function pairingFlags(
  pieces: { itemId: string; slot: OutfitSlot }[],
  saved: ReadonlySet<string>,
): { verifiedFamiliar: boolean; newPairing: boolean } {
  const verifiedFamiliar = isVerifiedFamiliar(pieces, saved);
  return { verifiedFamiliar, newPairing: !verifiedFamiliar && isNewPairing(pieces, saved) };
}

/** What the level tag says. An unproven familiar look is only "Safe". */
export function levelLabel(look: { level: AlphaLevel | null; verifiedFamiliar: boolean }): string | null {
  if (!look.level) return null;
  if (look.level === "familiar" && !look.verifiedFamiliar) return "Safe";
  return LEVEL_LABELS[look.level];
}
