"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Sheet from "@/components/Sheet";
import {
  ActiveFilters,
  FilterButton,
  FilterFields,
  FilterHead,
  ShowButton,
} from "@/components/ItemFilterPanel";
import { slotsForItem } from "@/lib/items/category-check";
import { filterCount, NO_FILTER, passesFilter, type ItemFilter } from "@/lib/items/filter";
import { searchItems } from "@/lib/items/search";
import {
  CATEGORY_LABELS,
  MULTI_SLOTS,
  isLayer,
  OUTFIT_SLOTS,
  type Category,
  type OutfitSlot,
} from "@/lib/taxonomy";
import type { Item } from "@/lib/items/repo";
import { imageUrl } from "@/lib/images/url";

export interface ItemPickerProps {
  open: boolean;
  /** The slot being filled. `null` searches the whole closet and files each
   * piece under its natural slot. */
  slot: OutfitSlot | null;
  /** Items already in the outfit — shown as picked, and tapping removes them. */
  selectedIds: string[];
  onSlotChange: (slot: OutfitSlot | null) => void;
  onPick: (item: Item, slot: OutfitSlot) => void;
  onUnpick: (item: Item) => void;
  onClose: () => void;
}

export default function ItemPicker({
  open,
  slot,
  selectedIds,
  onSlotChange,
  onPick,
  onUnpick,
  onClose,
}: ItemPickerProps) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ItemFilter>(NO_FILTER);
  const [filtering, setFiltering] = useState(false);
  /** null until the first answer. Kept between openings, so only one ever waits. */
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  /*
   * THE WHOLE CLOSET, ONCE PER OPENING, and everything after that happens here.
   *
   * It used to ask the server on every pause in typing, for 120 garments,
   * newest first, and then keep the ones that fit the open slot. So in a
   * closet of 222 the older half could not be browsed to at all, and
   * "Nothing matched" flashed between a keystroke and its answer.
   */
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetch("/api/items?limit=1000", { signal: controller.signal })
      .then((r) => r.json())
      .then((payload) => {
        if (!payload.ok) throw new Error(payload.error ?? "Could not open your closet");
        setItems(payload.data.items as Item[]);
        setError(null);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not open your closet");
      });
    return () => controller.abort();
  }, [open]);

  /*
   * A search and a colour are about the piece she was looking for, so they end
   * with the sheet: a "linen dress" left behind made Shoes look empty. Season
   * and work are about the occasion and stay for the rest of the outfit.
   */
  const close = useCallback(() => {
    setQuery("");
    setFiltering(false);
    setFilter((f) => ({ ...f, colors: [] }));
    onClose();
  }, [onClose]);

  const picked = useMemo(() => new Set(selectedIds), [selectedIds]);
  const slotted = useMemo(
    () => (items ?? []).map((item) => ({ item, slots: slotsForItem(item) })),
    [items],
  );
  const inSlot = useCallback(
    (s: OutfitSlot | null) => slotted.filter((x) => !s || x.slots.includes(s)).map((x) => x.item),
    [slotted],
  );

  const view = useMemo(() => {
    const here = inSlot(slot).filter((i) => passesFilter(i, filter));
    const found = searchItems(here, query);
    if (!query.trim() || (found.items.length && !found.close)) return { ...found, elsewhere: [] };
    // An exact match in another slot beats a respelling in this one.
    const everywhere = searchItems(inSlot(null).filter((i) => passesFilter(i, filter)), query);
    const use = !everywhere.close || !found.items.length;
    const ids = new Set(everywhere.items.map((i) => i.id));
    const elsewhere =
      slot && use
        ? OUTFIT_SLOTS.filter((s) => s !== slot)
            .map((s) => ({ slot: s, count: slotted.filter((x) => x.slots[0] === s && ids.has(x.item.id)).length }))
            .filter((e) => e.count > 0)
        : [];
    return elsewhere.length ? { items: [], close: false, elsewhere } : { ...found, elsewhere: [] };
  }, [inSlot, slotted, slot, filter, query]);

  const changeSlot = useCallback(
    (next: OutfitSlot | null) => {
      // "black", then Shoes, means black shoes. "Linen dress", then Shoes,
      // means she has moved on: a search with nothing there is dropped.
      if (query.trim() && !searchItems(inSlot(next), query).items.length) setQuery("");
      onSlotChange(next);
    },
    [query, inSlot, onSlotChange],
  );

  const choose = useCallback(
    (item: Item) => {
      if (picked.has(item.id)) {
        onUnpick(item);
        return;
      }
      const target = slot ?? slotsForItem(item)[0];
      if (!target) return;
      onPick(item, target);
      // A one-piece slot closes the sheet from the outside.
      if (!MULTI_SLOTS.has(target)) {
        setQuery("");
        setFilter((f) => ({ ...f, colors: [] }));
      }
    },
    [picked, slot, onPick, onUnpick],
  );

  if (!open) return null;

  const filters = filterCount(filter);
  const noun = slot ? CATEGORY_LABELS[slot as Category].toLowerCase() : "pieces";

  if (filtering) {
    return (
      <Sheet
        open
        label="Filter"
        onClose={close}
        head={<FilterHead filter={filter} onChange={setFilter} onBack={() => setFiltering(false)} />}
      >
        <FilterFields filter={filter} onChange={setFilter} />
        <div className="sticky bottom-0 -mx-4 mt-5 border-t border-edge bg-canvas px-4 pt-4">
          <ShowButton count={view.items.length} onClick={() => setFiltering(false)} />
        </div>
      </Sheet>
    );
  }

  const heading = slot ? CATEGORY_LABELS[slot as Category] : "Your closet";

  return (
    <Sheet
      open={open}
      label={slot ? `Pick a ${CATEGORY_LABELS[slot as Category].toLowerCase()} piece` : "Find a piece"}
      onClose={close}
      head={
        <div className="space-y-2.5">
          <div className="flex items-center gap-3">
            <h2 className="min-w-0 flex-1 truncate text-[17px] font-semibold tracking-tight">
              {heading}
            </h2>
            <button className="tap -mr-2 px-2 text-[15px] font-semibold text-accent" onClick={close}>
              Done
            </button>
          </div>

          {/* 16px, like every text field in the app: anything smaller and iOS
              zooms the page on focus and never zooms back. */}
          {/*
            No autoFocus, deliberately.

            It raised the keyboard the instant the sheet opened, leaving about
            two and a half garments visible between the chips and the keyboard
            — before the user had asked to do anything. The sheet is called
            "Your closet" and the common case is browsing it and tapping a
            garment, not typing. Tapping the field still raises the keyboard,
            for the times when searching IS the intent.
          */}
          <div className="flex gap-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="field min-w-0 flex-1"
            type="search"
            enterKeyHint="search"
            autoCapitalize="none"
            autoCorrect="off"
            placeholder={slot ? `Search ${noun}` : "blue blouse, linen, jeans…"}
            aria-label={slot ? `Search ${noun}` : "Search your closet"}
          />
          <FilterButton count={filters} onClick={() => setFiltering(true)} />
          </div>

          {/* The slot chips are the filter and the destination at once: whatever
              you tap next goes into the slot highlighted here. */}
          <div className="scroll-row py-0.5">
            <Chip label="Anything" active={slot === null} onClick={() => changeSlot(null)} />
            {OUTFIT_SLOTS.map((s) => (
              <Chip
                key={s}
                label={CATEGORY_LABELS[s as Category]}
                active={slot === s}
                onClick={() => changeSlot(s)}
              />
            ))}
          </div>
          <ActiveFilters filter={filter} onChange={setFilter} />
        </div>
      }
    >
      {/* A steady height: the sheet hangs from the bottom, so a list that shrank
          with every letter dragged the search field down the screen. */}
      <div className="min-h-[46dvh]">
      {error && <p className="py-3 text-[13px] text-danger">{error}</p>}

      {!error && view.items.length === 0 && (
        <div className="flex flex-col items-center gap-2 px-3 py-8 text-center" data-testid="picker-empty">
          <p className="text-[14px] leading-relaxed text-muted">
            {items === null
              ? "Opening your closet…"
              : query.trim()
                ? `No ${noun} match “${query.trim()}”${filters ? " with this filter" : ""}.`
                : filters
                  ? `No ${noun} fit this filter.`
                  : slot
                    ? `No ${noun} in your closet yet.`
                    : "Your closet is empty."}
          </p>
          {view.elsewhere.map((e) => (
            <button key={e.slot} type="button" className={EXIT} onClick={() => onSlotChange(e.slot)}>
              {e.count} in {CATEGORY_LABELS[e.slot as Category]} <span aria-hidden>›</span>
            </button>
          ))}
          {items !== null && filters > 0 && (
            <button type="button" className={EXIT} onClick={() => setFilter(NO_FILTER)}>
              Clear the filter
            </button>
          )}
          {items !== null && query.trim() && (
            <button type="button" className={EXIT} onClick={() => setQuery("")}>
              Show all {noun}
            </button>
          )}
        </div>
      )}

      {view.close && (
        <p className="pb-1 pt-1 text-[13px] text-muted" data-testid="picker-close">
          Nothing spelled “{query.trim()}”. Closest:
        </p>
      )}

      <ul className="divide-y divide-edge">
        {view.items.map((item) => (
          <li key={item.id}>
            <Row item={item} picked={picked.has(item.id)} onClick={() => choose(item)} />
          </li>
        ))}
      </ul>
      </div>
    </Sheet>
  );
}

/** A way out of an empty list. Tinted, so it reads as a tap and not a caption. */
const EXIT =
  "min-h-11 rounded-xl bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] px-4 text-[14px] font-semibold text-accent active:opacity-70";

function Row({ item, picked, onClick }: { item: Item; picked: boolean; onClick: () => void }) {
  const imageId = item.primaryImageId ?? item.imageIds[0];
  const unusable = slotsForItem(item).length === 0;

  return (
    <button
      onClick={onClick}
      disabled={unusable}
      aria-pressed={picked}
      className="flex w-full items-center gap-3 py-2 text-left transition-colors
                 active:bg-sunk disabled:opacity-40"
    >
      <span className="cutout-bg size-12 shrink-0 overflow-hidden rounded-xl">
        {imageId ? (
          // The cutout rendition, like the tray: a garment on the checker reads
          // as a garment, and it matches the tile it is about to land in. Plain
          // <img> as everywhere else — the Next optimizer refuses local IPs,
          // which is how the phone connects.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl(imageId, "card")}
            alt=""
            loading="lazy"
            className="size-full object-contain p-0.5"
          />
        ) : null}
      </span>

      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-medium leading-tight">{item.name}</span>
        <span className="mt-1 flex items-center gap-1.5">
          {item.colors.slice(0, 3).map((c, i) => (
            <span
              key={`${c.hex}-${i}`}
              title={c.name}
              className="size-2.5 shrink-0 rounded-full ring-1 ring-black/10"
              style={{ backgroundColor: c.hex }}
            />
          ))}
          <span className="truncate text-[11px] text-muted">
            {[
              CATEGORY_LABELS[item.category as Category],
              isLayer(item) ? "layer" : null,
              item.brand,
              item.status !== "owned" ? item.status : null,
              unusable ? "not worn in an outfit" : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
      </span>

      <span
        aria-hidden
        className={`flex size-8 shrink-0 items-center justify-center rounded-full border text-[15px] leading-none ${
          picked ? "border-accent bg-accent text-accent-ink" : "border-edge text-muted"
        }`}
      >
        {picked ? (
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round">
            <path d="m5 12.5 4.5 4.5L19 7" />
          </svg>
        ) : (
          "+"
        )}
      </span>
    </button>
  );
}

function Chip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);

  // Eight slots don't fit across 430px, so opening the picker on "Jewelry"
  // would otherwise highlight a chip that is off the right edge — you'd have no
  // idea what the sheet was filtered to.
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [active]);

  return (
    <button ref={ref} onClick={onClick} aria-pressed={active} className={`chip ${active ? "chip-on" : ""}`}>
      {label}
    </button>
  );
}
