"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  CATEGORY_TO_SLOT,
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

  // Escape closes, and the keyboard should be ready the moment the sheet is —
  // this is opened one-handed in front of a wardrobe.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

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

  const heading = slot ? `Pick a ${CATEGORY_LABELS[slot].toLowerCase()} piece` : "Find a piece";

  return (
    <div className="fixed inset-0 z-30 flex flex-col justify-end sm:items-center sm:justify-center">
      <button
        aria-label="Close picker"
        className="absolute inset-0 bg-ink/40 backdrop-blur-[2px]"
        onClick={onClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={heading}
        className="card relative flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-b-none
                   sm:max-h-[80dvh] sm:max-w-lg sm:rounded-2xl"
      >
        <div className="space-y-3 border-b border-edge p-4 pb-3">
          {/* A grab handle: the sheet is dragged into view by thumb on a phone. */}
          <div className="mx-auto h-1 w-10 rounded-full bg-edge sm:hidden" />

          <div className="flex items-center gap-3">
            <h2 className="text-base font-semibold">{heading}</h2>
            <button className="btn-ghost ml-auto px-3 py-1" onClick={onClose}>
              Done
            </button>
          </div>

          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="field"
            type="search"
            placeholder="blue blouse, black jeans, linen…"
            aria-label="Search your closet"
          />

          {/* The slot chips are the filter and the destination at once: whatever
              you tap next goes into the slot highlighted here. */}
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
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

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {error && <p className="px-2 py-3 text-sm text-danger">{error}</p>}

          {!error && visible.length === 0 && (
            <p className="px-3 py-10 text-center text-sm text-muted">
              {loading
                ? "Looking…"
                : query.trim()
                  ? "Nothing matched. Try a colour, a fabric, or part of the name."
                  : slot
                    ? `No ${CATEGORY_LABELS[slot].toLowerCase()} in your closet yet.`
                    : "Your closet is empty."}
            </p>
          )}

          <ul className="space-y-1">
            {visible.map((item) => (
              <li key={item.id}>
                <Row item={item} picked={picked.has(item.id)} onClick={() => choose(item)} />
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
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
      className={`flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors
        disabled:opacity-40 ${picked ? "bg-sunk" : "hover:bg-sunk"}`}
    >
      <span className="cutout-bg size-14 shrink-0 overflow-hidden rounded-lg">
        {imageId ? (
          // Plain <img>, as everywhere else: the thumb rendition is already
          // sized and the Next optimizer refuses local IPs, which is how the
          // phone connects.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl(imageId, "thumb")}
            alt=""
            loading="lazy"
            className="size-full object-contain p-0.5"
          />
        ) : null}
      </span>

      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{item.name}</span>
        <span className="block truncate text-xs text-muted">
          {[
            CATEGORY_LABELS[item.category as Category],
            item.brand,
            item.status !== "owned" ? item.status : null,
            unusable ? "not worn in an outfit" : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        {item.colors.length > 0 && (
          <span className="mt-1 flex gap-1">
            {item.colors.slice(0, 4).map((c, i) => (
              <span
                key={`${c.hex}-${i}`}
                title={c.name}
                className="size-2.5 rounded-full border border-edge"
                style={{ backgroundColor: c.hex }}
              />
            ))}
          </span>
        )}
      </span>

      <span
        className={`shrink-0 text-xs font-medium ${picked ? "text-accent" : "text-muted"}`}
        aria-hidden
      >
        {picked ? "Remove" : "Add"}
      </span>
    </button>
  );
}

function Chip({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`shrink-0 rounded-full border px-3 py-1 text-sm transition-colors ${
        active
          ? "border-accent bg-accent text-accent-ink"
          : "border-edge bg-surface text-muted hover:bg-sunk"
      }`}
    >
      {label}
    </button>
  );
}
