import type { Item } from "@/lib/items/repo";
import type { WearChoice } from "./stylist-alpha-types";

/**
 * THE SEAM FOR BUILDER 2's WEAR-TYPE FILTER (stylist-05), and deliberately
 * nothing more.
 *
 * "One implementation of the filter, imported by both stylists. Not two
 * copies." Until wear-01/stylist-05 land there is no `items.wear_type` to
 * filter on, so only "any" exists and the alpha does not render the chips.
 * When they land this file becomes a re-export of Builder 2's function, and
 * every look, swap candidate and nudge the alpha offers already goes through
 * it — that is why it is one call site rather than a rule each feature
 * remembers.
 */
export const WEAR_FILTER_READY = false;

export function applyWearFilter(items: Item[], wear: WearChoice): Item[] {
  if (wear !== "any") {
    throw new Error("The work/non-work filter is not available yet.");
  }
  return items;
}

export function wearCounts(): Record<WearChoice, number> | null {
  return null;
}
