"use client";

import SegmentedChoice from "./SegmentedChoice";
import { WEAR_FILTER_LABELS, WEAR_FILTERS, type WearCounts, type WearFilter } from "@/lib/taxonomy";

/**
 * "For  [ Anything | Work | Not work ]" — the stylist's work filter, as one
 * segmented control.
 *
 * It replaced three chips that sat under "Dress me" in the same pill shape as
 * the example prompts, so they read as more prompts: "the colors for the
 * stylist blend and it's not natural." One pill track is one object, so it
 * reads as a setting, and three options are shown rather than hidden in a
 * menu. No `chip` class, deliberately.
 *
 * It sits under the request, above the examples: it modifies THIS request.
 *
 * Shown only once she has tagged something Work only or Not for work. Before
 * that every garment is Anytime and every option admits the whole closet, so
 * the control would change nothing — and a knob that does nothing is one more
 * thing to lose her in. An option whose pool is empty is left out.
 *
 * Shared by classic and the alpha, so the two cannot drift.
 */
export default function WearFor({
  value,
  onChange,
  counts,
  disabled,
}: {
  value: WearFilter;
  onChange: (w: WearFilter) => void;
  counts: WearCounts;
  disabled?: boolean;
}) {
  if (!counts.tagged) return null;
  const options = WEAR_FILTERS.filter((w) => w === "any" || w === value || counts[w] > 0).map((w) => ({
    value: w,
    label: WEAR_FILTER_LABELS[w],
  }));
  return (
    <div className="flex items-center gap-3" data-testid="wear-for">
      <span className="shrink-0 text-[15px] font-medium">For</span>
      <SegmentedChoice label="What the look is for" options={options} value={value} onChange={onChange} disabled={disabled} />
    </div>
  );
}
