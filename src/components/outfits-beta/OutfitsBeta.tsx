"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import LookCard from "./LookCard";
import FilterSheet from "./FilterSheet";
import {
  NO_FILTERS,
  brandsIn,
  WORN_LABELS,
  FOR_LABELS,
  filtersActive,
  passesFilters,
  searchLooks,
  type BetaFilters,
  type BetaLook,
} from "@/lib/outfits/beta";
import { exactMatch, resolveBrand, textScore } from "@/lib/outfits/fuzzy";

/**
 * The Outfits tab of the beta: one search field, one filter button beside it,
 * and the looks as flat-lay cards with the caption alongside.
 *
 * Everything narrows in the browser over looks the server already sent —
 * typing never waits on a request, and nothing here calls a model. The query
 * and filters ride in the URL (replaceState), so opening a look and coming
 * back keeps them.
 */
export default function OutfitsBeta({
  looks,
  suitcaseNames,
  initialQuery,
  initialExact,
  initialFilters,
}: {
  looks: BetaLook[];
  suitcaseNames: Record<string, string>;
  initialQuery: string;
  initialExact: boolean;
  initialFilters: BetaFilters;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [exact, setExact] = useState(initialExact);
  const [filters, setFilters] = useState<BetaFilters>(initialFilters);
  const [sheet, setSheet] = useState(false);

  // Keep the URL in step, so Back from a look restores this exact view.
  const qs = useMemo(() => {
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (exact && query.trim()) params.set("exact", "1");
    for (const b of filters.brands) params.append("brand", b);
    for (const c of filters.categories) params.append("has", c);
    if (filters.for !== "any") params.set("for", filters.for);
    if (filters.worn !== "any") params.set("worn", filters.worn);
    for (const w of filters.warmth) params.append("warmth", String(w));
    return params.toString();
  }, [query, exact, filters]);
  const backHref = `/outfits/beta${qs ? `?${qs}` : ""}`;
  useEffect(() => {
    if (backHref !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(window.history.state, "", backHref);
    }
  }, [backHref]);

  const filtered = useMemo(() => looks.filter((l) => passesFilters(l, filters)), [looks, filters]);
  const result = useMemo(() => searchLooks(filtered, query, { exact }), [filtered, query, exact]);
  // The brand the query WOULD resolve to — offered back after "search exactly".
  const wouldBe = useMemo(
    () => (exact ? resolveBrand(query, brandsIn(filtered).map((b) => b.brand)) : null),
    [exact, query, filtered],
  );

  const searching = query.trim().length > 0;
  const active = filtersActive(filters);
  const activeCount =
    filters.brands.length +
    filters.categories.length +
    (filters.worn !== "any" ? 1 : 0) +
    (filters.for !== "any" ? 1 : 0) +
    filters.warmth.length;
  const heading = searching || active
    ? `${result.hits.length} ${result.hits.length === 1 ? "look" : "looks"}${
        filters.for !== "any" ? ` · ${FOR_LABELS[filters.for].toLowerCase()}` : ""
      }${filters.worn !== "any" ? ` · ${WORN_LABELS[filters.worn].toLowerCase()}` : ""
      }`
    : "All looks";

  return (
    <div>
      <div className="flex gap-2">
        <label
          className={`field flex min-w-0 flex-1 items-center gap-2.5 py-0 ${searching ? "border-accent" : ""}`}
        >
          <svg viewBox="0 0 24 24" className="size-5 shrink-0 text-muted" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
            <circle cx="11" cy="11" r="6.5" />
            <path d="m16 16 4 4" />
          </svg>
          {/* A search field stays inline: results show while typing, which a
              full-screen text layer would hide (CLAUDE.md's two exceptions). */}
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setExact(false);
            }}
            placeholder="Search looks, pieces, brands"
            autoCapitalize="none"
            autoCorrect="off"
            enterKeyHint="search"
            className="min-h-11 min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
            data-testid="beta-search"
          />
          {searching && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setQuery("");
                setExact(false);
              }}
              className="tap -mr-2 flex items-center justify-center text-muted"
            >
              <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          )}
        </label>

        <button
          type="button"
          onClick={() => setSheet(true)}
          aria-label={activeCount ? `Filters, ${activeCount} on` : "Filters"}
          className={`relative flex size-11 shrink-0 items-center justify-center rounded-xl border bg-surface active:bg-sunk ${
            active ? "border-accent text-accent" : "border-edge text-muted"
          }`}
          data-testid="beta-filter-button"
        >
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
            <path d="M4 8h9M17 8h3M4 16h3M11 16h9" />
            <circle cx="15" cy="8" r="2" />
            <circle cx="9" cy="16" r="2" />
          </svg>
          {activeCount > 0 && (
            <span className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full border border-accent bg-canvas text-[11px] font-semibold tabular-nums text-accent">
              {activeCount}
            </span>
          )}
        </button>
      </div>

      {/* The guess, stated, with the way out of it beside it. */}
      {result.brand && (
        <p className="mt-2 text-[13px] leading-snug text-muted" data-testid="beta-brand-line">
          Showing results for <strong className="font-semibold text-ink">{result.brand}</strong>.{" "}
          <button
            type="button"
            onClick={() => setExact(true)}
            className="-my-3 py-3 font-medium text-accent active:opacity-60"
            data-testid="beta-search-exactly"
          >
            Search “{query.trim()}” instead
          </button>
        </p>
      )}
      {exact && searching && (
        <p className="mt-2 text-[13px] leading-snug text-muted" data-testid="beta-exact-line">
          Showing exact matches for “{query.trim()}”.
          {wouldBe && (
            <>
              {" "}
              <button
                type="button"
                onClick={() => setExact(false)}
                className="-my-3 py-3 font-medium text-accent active:opacity-60"
              >
                Show {wouldBe} instead
              </button>
            </>
          )}
        </p>
      )}

      <div className="mt-4 flex items-center justify-between">
        <p className="label mb-0" data-testid="beta-heading">
          {heading}
        </p>
        {active && (
          <button
            type="button"
            onClick={() => setFilters(NO_FILTERS)}
            className="-my-3 py-3 text-[13px] font-medium text-accent active:opacity-60"
          >
            Clear filters
          </button>
        )}
      </div>

      {result.hits.length === 0 ? (
        <div className="card mt-2 flex flex-col items-center gap-3 px-6 py-10 text-center" data-testid="beta-empty">
          <p className="text-[15px] font-medium">
            {looks.length === 0 ? "No looks yet." : "Nothing matches that."}
          </p>
          <p className="max-w-[17rem] text-[13px] leading-relaxed text-muted">
            {looks.length === 0
              ? "Save a look from the stylist or Mix & match and it shows up here."
              : "Try fewer filters, or a different word."}
          </p>
          {/* The first thing a new closet sees here, so it carries the ways out. */}
          {looks.length === 0 && (
            <div className="mt-1 flex w-full max-w-[17rem] flex-col gap-2">
              <Link href="/stylist" className="btn-block">
                Ask the stylist
              </Link>
              <Link href="/build" className="btn-ghost w-full">
                Mix &amp; match
              </Link>
            </div>
          )}
        </div>
      ) : (
        <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {result.hits.map((hit) => {
            const q = query.trim();
            // Nothing visible matched (no piece, not the name): say what did —
            // her request first, then a wear note — so the hit is explained.
            const hits = (text: string) => (exact ? exactMatch(q, text) : textScore(q, text) > 0);
            const unexplained = searching && hit.matched.length === 0 && !hits(hit.look.name);
            const askedHit = unexplained && hit.look.asked && hits(hit.look.asked) ? hit.look.asked : null;
            const noteHit = unexplained && !askedHit ? (hit.look.notes.find(hits) ?? null) : null;
            return (
              <LookCard
                key={hit.look.id}
                look={hit.look}
                href={`/outfits/${hit.look.id}?back=${encodeURIComponent(backHref)}`}
                suitcaseNames={suitcaseNames}
                matched={searching ? hit.matched : []}
                brand={result.brand}
                noteHit={noteHit}
                askedHit={askedHit}
              />
            );
          })}
        </div>
      )}

      {sheet && (
      <FilterSheet
        open
        looks={looks}
        filters={filters}
        onApply={(next) => {
          setFilters(next);
          setSheet(false);
        }}
        onClose={() => setSheet(false)}
        countFor={(f) => searchLooks(looks.filter((l) => passesFilters(l, f)), query, { exact }).hits.length}
      />
      )}
    </div>
  );
}
