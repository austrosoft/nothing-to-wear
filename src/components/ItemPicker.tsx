"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Sheet from "@/components/Sheet";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  CATEGORY_TO_SLOT,
  isLayer,
  OUTFIT_SLOTS,
  type Category,
  type OutfitSlot,
} from "@/lib/taxonomy";
import type { Item } from "@/lib/items/repo";
import { imageUrl } from "@/lib/images/url";

/**
 * Which categories naturally land in a slot, derived from the taxonomy rather
 * than written out again — `activewear` belongs in `top`, `swimwear` in
 * `dress`, and that mapping should only ever be stated in one place.
 */
const SLOT_CATEGORIES: Record<OutfitSlot, Category[]> = OUTFIT_SLOTS.reduce(
  (acc, slot) => {
    acc[slot] = CATEGORIES.filter((c) => CATEGORY_TO_SLOT[c] === slot);
    return acc;
  },
  {} as Record<OutfitSlot, Category[]>,
);

/** Long enough that typing doesn't fire a request per keystroke, short enough
 * that it still feels like the closet is answering you. */
const DEBOUNCE_MS = 180;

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
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // One fetch for the raw query; the slot filter is applied below without a
  // round trip, so switching slots is instant.
  useEffect(() => {
    if (!open) return;

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ limit: "120" });
        if (query.trim()) params.set("q", query.trim());
        const response = await fetch(`/api/items?${params}`, { signal: controller.signal });
        const payload = await response.json();
        if (!payload.ok) throw new Error(payload.error ?? "Search failed");
        setItems(payload.data.items as Item[]);
        setError(null);
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Search failed");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, query ? DEBOUNCE_MS : 0);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  const picked = useMemo(() => new Set(selectedIds), [selectedIds]);

  const visible = useMemo(() => {
    if (!slot) return items;
    const allowed = new Set<string>(SLOT_CATEGORIES[slot]);
    return items.filter((item) => allowed.has(item.category));
  }, [items, slot]);

  const choose = useCallback(
    (item: Item) => {
      if (picked.has(item.id)) {
        onUnpick(item);
        return;
      }
      const target = slot ?? CATEGORY_TO_SLOT[item.category as Category];
      if (!target) return;
      onPick(item, target);
    },
    [picked, slot, onPick, onUnpick],
  );

  if (!open) return null;

  const heading = slot ? CATEGORY_LABELS[slot as Category] : "Your closet";

  return (
    <Sheet
      open={open}
      label={slot ? `Pick a ${CATEGORY_LABELS[slot as Category].toLowerCase()} piece` : "Find a piece"}
      onClose={onClose}
      head={
        <div className="space-y-2.5">
          <div className="flex items-center gap-3">
            <h2 className="min-w-0 flex-1 truncate text-[17px] font-semibold tracking-tight">
              {heading}
            </h2>
            <button className="tap -mr-2 px-2 text-[15px] font-semibold text-accent" onClick={onClose}>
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
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="field"
            type="search"
            enterKeyHint="search"
            autoCapitalize="none"
            autoCorrect="off"
            placeholder="blue blouse, linen, black jeans…"
            aria-label="Search your closet"
          />

          {/* The slot chips are the filter and the destination at once: whatever
              you tap next goes into the slot highlighted here. */}
          <div className="scroll-row py-0.5">
            <Chip label="Anything" active={slot === null} onClick={() => onSlotChange(null)} />
            {OUTFIT_SLOTS.map((s) => (
              <Chip
                key={s}
                label={CATEGORY_LABELS[s as Category]}
                active={slot === s}
                onClick={() => onSlotChange(s)}
              />
            ))}
          </div>
        </div>
      }
    >
      {error && <p className="py-3 text-[13px] text-danger">{error}</p>}

      {!error && visible.length === 0 && (
        <p className="px-3 py-10 text-center text-[13px] leading-relaxed text-muted">
          {loading
            ? "Looking…"
            : query.trim()
              ? "Nothing matched. Try a colour, a fabric, or part of the name."
              : slot
                ? `No ${CATEGORY_LABELS[slot as Category].toLowerCase()} in your closet yet.`
                : "Your closet is empty."}
        </p>
      )}

      <ul className="divide-y divide-edge">
        {visible.map((item) => (
          <li key={item.id}>
            <Row item={item} picked={picked.has(item.id)} onClick={() => choose(item)} />
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

function Row({ item, picked, onClick }: { item: Item; picked: boolean; onClick: () => void }) {
  const imageId = item.primaryImageId ?? item.imageIds[0];
  const slot = CATEGORY_TO_SLOT[item.category as Category];
  const unusable = slot === null;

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
