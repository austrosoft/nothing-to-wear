"use client";

import Link from "next/link";
import SegmentedChoice from "./SegmentedChoice";
import { WEAR_FILTER_LABELS, WEAR_FILTERS, WEAR_TYPE_LABELS, type WearCounts, type WearFilter } from "@/lib/taxonomy";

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
 * ALWAYS RENDERED (wear-03). It used to be hidden until she had tagged
 * something, on the reasoning that a knob that changes nothing is one more
 * thing to lose her in — and hidden read as REMOVED. Dominik, 29 Sep, looking
 * for it on a closet with no tags: "how else am I supposed to switch it on?
 * ... grayed out so people know ... otherwise they are not aware." So an
 * option with none of its own tag behind it is shown DISABLED, and one line
 * underneath says why and where to fix it.
 *
 * Shared by classic and the alpha, so the two cannot drift.
 */
/** The collapsed request's word for the filter: "· Work clothes". */
export function wearSummary(w: WearFilter): string | null {
  return w === "work" ? "Work clothes" : w === "non_work" ? "Not-work clothes" : null;
}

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
  const off = (w: WearFilter) => w !== "any" && !counts.tagged[w];
  const options = WEAR_FILTERS.map((w) => ({ value: w, label: WEAR_FILTER_LABELS[w], disabled: off(w) }));
  const missing = (["work", "non_work"] as const).filter(off);
  return (
    <div data-testid="wear-for">
      {/* alpha-11: "'for' isn't descriptive, maybe more like 'use clothes
          from:'". A section label like every other one, the track full width
          under it. */}
      <p className="label">Use clothes from</p>
      <SegmentedChoice label="Use clothes from" options={options} value={value} onChange={onChange} disabled={disabled} />
      {missing.length > 0 && (
        // The whole line is the link: a one-word inline link at 13px is a
        // target no thumb hits, and the line is only ever an instruction.
        <Link
          href="/closet?select=1"
          className="tap -mb-2 flex items-center text-[13px] leading-snug text-muted active:opacity-60"
          data-testid="wear-for-hint"
        >
          <span>
            {missing.length === 2
              ? "Nothing is tagged yet. Tag pieces Work only or Anytime in your "
              : missing[0] === "work"
                ? `Tag pieces ${WEAR_TYPE_LABELS.work} or ${WEAR_TYPE_LABELS.anytime} in your `
                : `Tag pieces ${WEAR_TYPE_LABELS.non_work} in your `}
            <span className="font-medium text-accent">Closet</span>
            {missing.length === 2 ? " to use this." : " to use it."}
          </span>
        </Link>
      )}
    </div>
  );
}
