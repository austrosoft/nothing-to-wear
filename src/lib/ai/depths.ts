/**
 * How hard the stylist is asked to think — the part of it the UI is allowed to
 * know about.
 *
 * Client-safe ON PURPOSE. This module imports nothing: no SDK, no database, no
 * `node:` anything, so a `"use client"` component can name a depth without
 * dragging `sharp` into the browser bundle. The model, the effort level and the
 * token budget live in `stylist.ts`, which is server-only — and they are keyed
 * by this same union, so adding a depth here fails the build until the server
 * side is filled in too.
 *
 * THIS IS A LIST THAT GROWS, not a pair of modes. Dominik: "Quick as default.
 * But then it should be very clear that you say more options. And then later we
 * can evolve the options, right? We can say like multiple options, think
 * harder, etc." So the number of outfits and the effort are parameters of one
 * call rather than two code paths, and `DEEPER` is a menu that happens to have
 * one row today.
 */
export const STYLIST_DEPTHS = ["quick", "deep"] as const;
export type StylistDepth = (typeof STYLIST_DEPTHS)[number];

export interface DepthFacts {
  /** What the button says. */
  label: string;
  /** One line under it, so "more options" means something before it is tapped. */
  hint: string;
  /** How many looks to expect. */
  outfits: number;
  /**
   * Roughly how long it takes, rounded to something a person would say out
   * loud, and rounded UP where the two measurements disagree.
   *
   * Quick benched at 3.1s and measured 4.0s against the live app, with the
   * first call of a session at 6.3s — cold start suspected, not isolated. Deep
   * benched at 18.9s and measured 16.5s live. A number that is optimistic is
   * the one that makes the app feel slow.
   */
  seconds: number;
}

export const DEPTH_FACTS: Record<StylistDepth, DepthFacts> = {
  quick: {
    label: "Quick idea",
    hint: "One look, straight away",
    outfits: 1,
    seconds: 4,
  },
  deep: {
    label: "More options",
    hint: "Three looks, thought through",
    outfits: 3,
    seconds: 20,
  },
};

/** What submit runs. At three seconds there is no reason to make her choose blind. */
export const DEFAULT_DEPTH: StylistDepth = "quick";

/**
 * The menu offered on a result. One row today; "multiple options" and "think
 * harder" are the rows he has already named, and they are new entries here
 * rather than a rewrite.
 */
export const DEEPER: StylistDepth[] = ["deep"];
