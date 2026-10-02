"use client";

import { useState } from "react";
import Sheet from "@/components/Sheet";
import SegmentedChoice from "@/components/SegmentedChoice";
import {
  FOR_FILTERS,
  FOR_LABELS,
  NO_FILTERS,
  WORN_FILTERS,
  WORN_LABELS,
  brandsIn,
  categoriesIn,
  type BetaFilters,
  type BetaLook,
  type ForFilter,
  type WornFilter,
} from "@/lib/outfits/beta";
import { WARMTH_SCALE, type Category } from "@/lib/taxonomy";
import { normalize } from "@/lib/outfits/fuzzy";

/** Brands shown before "+N more" — two rows and a bit at 430px. */
const BRANDS_SHOWN = 9;

/**
 * Every filter in one sheet: worn, brands, garment types, warmth.
 *
 * Edits a DRAFT. "Show N looks" applies it and says, before the tap, how many
 * looks that will be; the scrim and Escape leave the list as it was. Brands
 * and garment types are closed sets she picks from, so they WRAP — an option
 * a sideways drag away is an option she does not have.
 */
export default function FilterSheet({
  open,
  looks,
  filters,
  onApply,
  onClose,
  countFor,
}: {
  open: boolean;
  looks: BetaLook[];
  filters: BetaFilters;
  onApply: (f: BetaFilters) => void;
  onClose: () => void;
  /** How many looks a draft would show, search included. */
  countFor: (f: BetaFilters) => number;
}) {
  // Mounted only while open (see OutfitsBeta), so the draft starts from the
  // applied filters every time without an effect to copy them in.
  const [draft, setDraft] = useState(filters);
  const [allBrands, setAllBrands] = useState(false);

  const brands = brandsIn(looks);
  const categories = categoriesIn(looks);
  // A selected brand is never hidden behind "+N more".
  const shownBrands = allBrands
    ? brands
    : brands.filter((b, i) => i < BRANDS_SHOWN || draft.brands.some((d) => normalize(d) === normalize(b.brand)));
  const hiddenBrands = brands.length - shownBrands.length;
  const count = countFor(draft);

  const toggleBrand = (brand: string) =>
    setDraft((d) => {
      const on = d.brands.some((b) => normalize(b) === normalize(brand));
      return { ...d, brands: on ? d.brands.filter((b) => normalize(b) !== normalize(brand)) : [...d.brands, brand] };
    });
  const toggleCategory = (c: Category) =>
    setDraft((d) => ({
      ...d,
      categories: d.categories.includes(c) ? d.categories.filter((x) => x !== c) : [...d.categories, c],
    }));
  const toggleWarmth = (w: number) =>
    setDraft((d) => ({ ...d, warmth: d.warmth.includes(w) ? d.warmth.filter((x) => x !== w) : [...d.warmth, w] }));

  return (
    <Sheet
      open={open}
      label="Filter looks"
      onClose={onClose}
      head={
        <div className="flex items-center justify-between">
          <h2 className="text-[17px] font-semibold">Filter looks</h2>
          <button
            type="button"
            onClick={() => setDraft(NO_FILTERS)}
            className="tap -mr-2 px-2 text-[15px] text-muted active:opacity-60"
          >
            Clear all
          </button>
        </div>
      }
    >
      <div data-testid="beta-filter-sheet">
        {/* First: what a look is for is the filter she reaches for most. */}
        <p className="label mt-1">For</p>
        <div className="flex">
          <SegmentedChoice<ForFilter>
            label="For"
            options={FOR_FILTERS.map((f) => ({ value: f, label: FOR_LABELS[f] }))}
            value={draft.for}
            onChange={(f) => setDraft((d) => ({ ...d, for: f }))}
          />
        </div>

        <p className="label mt-5">Worn</p>
        <div className="flex">
          <SegmentedChoice<WornFilter>
            label="Worn"
            options={WORN_FILTERS.map((w) => ({ value: w, label: WORN_LABELS[w] }))}
            value={draft.worn}
            onChange={(worn) => setDraft((d) => ({ ...d, worn }))}
          />
        </div>

        {brands.length > 0 && (
          <>
            <p className="label mt-5">Has a piece from</p>
            <div className="flex flex-wrap gap-2" data-testid="beta-brand-chips">
              {shownBrands.map((b) => (
                <Pick
                  key={b.brand}
                  on={draft.brands.some((d) => normalize(d) === normalize(b.brand))}
                  onClick={() => toggleBrand(b.brand)}
                >
                  {b.brand}
                </Pick>
              ))}
              {hiddenBrands > 0 && (
                <button type="button" onClick={() => setAllBrands(true)} className="chip active:bg-sunk">
                  +{hiddenBrands} more
                </button>
              )}
            </div>
          </>
        )}

        {categories.length > 0 && (
          <>
            <p className="label mt-5">Has a</p>
            <div className="flex flex-wrap gap-2">
              {categories.map((c) => (
                <Pick key={c.category} on={draft.categories.includes(c.category)} onClick={() => toggleCategory(c.category)}>
                  {c.label}
                </Pick>
              ))}
            </div>
          </>
        )}

        <p className="label mt-5">Warmest piece</p>
        {/* Several may be on, so these are toggles on a track rather than a
            one-of segmented choice. Short labels, because five full weight
            words do not fit a fifth of 430px (the warmth picker's measure). */}
        <div className="flex gap-1 rounded-2xl bg-sunk p-1" role="group" aria-label="Warmest piece">
          {WARMTH_SCALE.map((step, i) => {
            const on = draft.warmth.includes(i + 1);
            return (
              <button
                key={step.short}
                type="button"
                role="checkbox"
                aria-checked={on}
                aria-label={step.label}
                onClick={() => toggleWarmth(i + 1)}
                className={`min-h-11 min-w-0 flex-1 rounded-xl px-1 text-[13px] font-medium transition-colors ${
                  on
                    ? "bg-raised font-semibold text-ink shadow-[0_1px_3px_rgba(0,0,0,0.12),0_1px_1px_rgba(0,0,0,0.06)]"
                    : "text-muted active:bg-surface"
                }`}
              >
                {step.short}
              </button>
            );
          })}
        </div>

        {/* Pinned to the bottom of the scrolling body: the one solid button. */}
        <div className="sticky bottom-0 -mx-4 mt-6 border-t border-edge bg-canvas px-4 pt-4">
          <button
            type="button"
            onClick={() => onApply(draft)}
            className="btn-block min-h-[52px]"
            data-testid="beta-filter-apply"
          >
            {count === 0 ? "No looks match" : `Show ${count} ${count === 1 ? "look" : "looks"}`}
          </button>
        </div>
      </div>
    </Sheet>
  );
}

/** A pick in a closed set: a tint and a tick when on, never the solid fill. */
function Pick({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`chip gap-1.5 ${on ? "border-accent bg-accent/10 text-accent" : "active:bg-sunk"}`}
    >
      {on && (
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="m5 12 5 5 9-10" />
        </svg>
      )}
      {children}
    </button>
  );
}
