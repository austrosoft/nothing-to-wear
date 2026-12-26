"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ColorGrid } from "@/components/ItemForm";
import SegmentedChoice from "@/components/SegmentedChoice";
import Sheet from "@/components/Sheet";
import { filterCount, filterToQuery, NO_FILTER, passesFilter, type ItemFilter } from "@/lib/items/filter";
import { colorEntry, SEASONS, WEAR_FILTER_LABELS, WEAR_FILTERS, type ColorName } from "@/lib/taxonomy";

/**
 * The one Filter (find-01): colour, season, work or not. One button beside the
 * search field, not three rows of chips — "the more we lose them in knobs and
 * switches the more we lose".
 *
 * Occasion is absent on purpose: garments do not carry one, and asking her to
 * tag two hundred pieces to make a filter work is the wrong way round.
 */
export function FilterButton({ count, onClick }: { count: number; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid="filter-button"
      aria-label={count ? `Filter, ${count} on` : "Filter"}
      className={`flex h-12 shrink-0 items-center gap-1.5 rounded-xl border px-3.5 text-[15px] font-medium active:opacity-70 ${
        count
          ? "border-accent bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] text-accent"
          : "border-edge bg-surface text-ink"
      }`}
    >
      <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
        <path d="M4 7h16M7 12h10M10 17h4" />
      </svg>
      Filter
      {count > 0 && <span className="tabular-nums">{count}</span>}
    </button>
  );
}

/** What is on, each one tap to take off. Only drawn while something is. */
export function ActiveFilters({ filter, onChange }: { filter: ItemFilter; onChange: (f: ItemFilter) => void }) {
  if (!filterCount(filter)) return null;
  const pill =
    "flex h-11 shrink-0 items-center gap-1.5 rounded-full border border-accent px-3 text-[14px] font-medium text-accent active:opacity-70";
  return (
    <div className="scroll-row py-0.5" data-testid="active-filters">
      {/* First, because the row grows: a trailing action walks off the edge. */}
      <button
        type="button"
        onClick={() => onChange(NO_FILTER)}
        className="flex h-11 shrink-0 items-center px-1 text-[14px] font-semibold text-accent active:opacity-70"
      >
        Clear
      </button>
      {filter.wear !== "any" && (
        <button type="button" className={pill} aria-label={`Remove ${WEAR_FILTER_LABELS[filter.wear]}`} onClick={() => onChange({ ...filter, wear: "any" })}>
          {WEAR_FILTER_LABELS[filter.wear]} <span aria-hidden>×</span>
        </button>
      )}
      {filter.seasons.map((s) => (
        <button key={s} type="button" className={pill} aria-label={`Remove ${s}`} onClick={() => onChange({ ...filter, seasons: filter.seasons.filter((x) => x !== s) })}>
          <span className="capitalize">{s}</span> <span aria-hidden>×</span>
        </button>
      ))}
      {filter.colors.map((c) => (
        <button key={c} type="button" className={pill} aria-label={`Remove ${c}`} onClick={() => onChange({ ...filter, colors: filter.colors.filter((x) => x !== c) })}>
          <span className="size-3 rounded-full ring-1 ring-black/10" style={{ background: colorEntry(c)?.swatch ?? colorEntry(c)?.hex }} />
          <span className="capitalize">{c}</span> <span aria-hidden>×</span>
        </button>
      ))}
    </div>
  );
}

/** The choices themselves, for whichever sheet they are drawn in. */
export function FilterFields({ filter, onChange }: { filter: ItemFilter; onChange: (f: ItemFilter) => void }) {
  return (
    <div className="space-y-5 pt-1">
      <div>
        <span className="label">Worn for</span>
        <SegmentedChoice
          label="Worn for"
          testId="filter-wear"
          options={WEAR_FILTERS.map((w) => ({ value: w, label: WEAR_FILTER_LABELS[w] }))}
          value={filter.wear}
          onChange={(wear) => onChange({ ...filter, wear })}
        />
      </div>
      <div>
        <span className="label">Season</span>
        <div className="grid grid-cols-4 gap-2">
          {SEASONS.map((s) => {
            const on = filter.seasons.includes(s);
            return (
              <button
                key={s}
                type="button"
                aria-pressed={on}
                onClick={() =>
                  onChange({ ...filter, seasons: on ? filter.seasons.filter((x) => x !== s) : [...filter.seasons, s] })
                }
                className={`min-h-11 rounded-xl border text-[14px] font-medium capitalize active:opacity-70 ${
                  on
                    ? "border-accent bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] text-accent"
                    : "border-edge bg-surface text-muted"
                }`}
              >
                {s}
              </button>
            );
          })}
        </div>
      </div>
      <div>
        <span className="label">Colour</span>
        <ColorGrid
          value={filter.colors.map((name) => ({ name, hex: colorEntry(name)?.hex ?? "#000000" }))}
          onChange={(next) => onChange({ ...filter, colors: next.map((c) => c.name as ColorName) })}
        />
      </div>
    </div>
  );
}

/** "Show 12 pieces": the count is live, so an empty answer is seen before the tap. */
export function ShowButton({ count, onClick }: { count: number; onClick: () => void }) {
  return (
    <button type="button" className="btn-block" disabled={count === 0} onClick={onClick} data-testid="filter-show">
      {count === 0 ? "Nothing fits that" : `Show ${count} ${count === 1 ? "piece" : "pieces"}`}
    </button>
  );
}

/** Title on the left, Clear on the right while there is something to clear. */
export function FilterHead({
  filter,
  onChange,
  onBack,
}: {
  filter: ItemFilter;
  onChange: (f: ItemFilter) => void;
  onBack?: () => void;
}) {
  return (
    <div className="flex min-h-11 items-center gap-2">
      {onBack && (
        <button type="button" aria-label="Back to the pieces" onClick={onBack} className="tap -ml-3 grid place-items-center text-[22px] text-accent">
          ‹
        </button>
      )}
      <h2 className="min-w-0 flex-1 text-[17px] font-semibold tracking-tight">Filter</h2>
      {filterCount(filter) > 0 && (
        <button type="button" onClick={() => onChange(NO_FILTER)} className="tap -mr-2 px-2 text-[15px] font-medium text-accent">
          Clear
        </button>
      )}
    </div>
  );
}

function useClosetFilterNav(params: Record<string, string | undefined>) {
  const router = useRouter();
  return (f: ItemFilter) => {
    const q = new URLSearchParams(
      Object.entries({ ...params, ...filterToQuery(f) }).filter((e): e is [string, string] => Boolean(e[1])),
    ).toString();
    router.push(q ? `/closet?${q}` : "/closet");
  };
}

export function ClosetActiveFilters({
  filter,
  params,
}: {
  filter: ItemFilter;
  params: Record<string, string | undefined>;
}) {
  const go = useClosetFilterNav(params);
  return <ActiveFilters filter={filter} onChange={go} />;
}

/**
 * The closet page's half: the same filter, kept in the URL like the search and
 * the category, so opening a garment and coming back keeps it.
 */
export function ClosetFilter({
  filter,
  params,
  pieces,
}: {
  filter: ItemFilter;
  /** The rest of the closet's URL, carried through untouched. */
  params: Record<string, string | undefined>;
  /** Just enough of each piece on screen to count what a choice would leave. */
  pieces: { colors: { name: string }[]; seasons: string[]; wearType: string | null }[];
}) {
  const go = useClosetFilterNav(params);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(filter);
  return (
    <>
      <FilterButton
        count={filterCount(filter)}
        onClick={() => {
          setDraft(filter);
          setOpen(true);
        }}
      />
      <Sheet
        open={open}
        label="Filter your closet"
        onClose={() => setOpen(false)}
        head={<FilterHead filter={draft} onChange={setDraft} />}
      >
        <FilterFields filter={draft} onChange={setDraft} />
        <div className="sticky bottom-0 -mx-4 mt-5 border-t border-edge bg-canvas px-4 pt-4">
          <ShowButton
            count={pieces.filter((p) => passesFilter(p, draft)).length}
            onClick={() => {
              setOpen(false);
              go(draft);
            }}
          />
        </div>
      </Sheet>
    </>
  );
}
