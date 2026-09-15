"use client";

import {
  CATEGORY_LABELS,
  MULTI_SLOTS,
  OUTFIT_SLOTS,
  type Category,
  type OutfitSlot,
} from "@/lib/taxonomy";
import type { Item } from "@/lib/items/repo";
import { imageUrl } from "@/lib/images/url";

export type SlotFill = Record<OutfitSlot, Item[]>;

export interface SlotTrayProps {
  slots: SlotFill;
  /** Tap anywhere on a slot to open the picker already filtered to it. */
  onOpenSlot: (slot: OutfitSlot) => void;
  onRemove: (slot: OutfitSlot, itemId: string) => void;
}

export function emptySlots(): SlotFill {
  return Object.fromEntries(OUTFIT_SLOTS.map((slot) => [slot, [] as Item[]])) as SlotFill;
}

export default function SlotTray({ slots, onOpenSlot, onRemove }: SlotTrayProps) {
  // The collage renderer drops top and bottom when a dress is present, so the
  // tray says so rather than letting the board quietly ignore two pieces.
  const hasDress = slots.dress.length > 0;

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {OUTFIT_SLOTS.map((slot) => (
        <SlotCard
          key={slot}
          slot={slot}
          items={slots[slot]}
          eclipsed={hasDress && (slot === "top" || slot === "bottom")}
          onOpen={() => onOpenSlot(slot)}
          onRemove={(itemId) => onRemove(slot, itemId)}
        />
      ))}
    </div>
  );
}

function SlotPhoto({ item, onOpen }: { item: Item; onOpen: () => void }) {
  const imageId = item.primaryImageId ?? item.imageIds[0];

  return (
    <button
      onClick={onOpen}
      title={`Swap ${item.name}`}
      className="cutout-bg block w-full overflow-hidden rounded-lg"
    >
      {imageId ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageUrl(imageId, "cutout")}
          alt={item.name}
          className="aspect-square w-full object-contain p-1"
        />
      ) : (
        <span className="flex aspect-square w-full items-center justify-center p-2 text-center text-xs text-muted">
          {item.name}
        </span>
      )}
    </button>
  );
}

function SlotCard({
  slot,
  items,
  eclipsed,
  onOpen,
  onRemove,
}: {
  slot: OutfitSlot;
  items: Item[];
  eclipsed: boolean;
  onOpen: () => void;
  onRemove: (itemId: string) => void;
}) {
  const label = CATEGORY_LABELS[slot as Category];
  const multi = MULTI_SLOTS.has(slot);

  if (items.length === 0) {
    return (
      <button
        onClick={onOpen}
        className="card flex aspect-square flex-col items-center justify-center gap-1 border-dashed
                   text-muted transition-colors hover:bg-sunk hover:text-ink"
      >
        <span className="text-2xl leading-none" aria-hidden>
          +
        </span>
        <span className="text-sm font-medium">{label}</span>
        {multi && <span className="text-[11px]">several allowed</span>}
      </button>
    );
  }

  return (
    <div className={`card relative overflow-hidden ${eclipsed ? "opacity-55" : ""}`}>
      <div className="flex items-baseline gap-2 px-3 pt-2">
        <span className="text-xs font-medium uppercase tracking-wide text-muted">{label}</span>
        {eclipsed && <span className="text-[11px] text-muted">under the dress</span>}
      </div>

      <ul className={items.length > 1 ? "grid grid-cols-2 gap-1 p-2" : "p-2"}>
        {items.map((item) => (
          <li key={item.id} className="relative">
            <SlotPhoto item={item} onOpen={onOpen} />
            <button
              onClick={() => onRemove(item.id)}
              aria-label={`Remove ${item.name}`}
              className="absolute right-1 top-1 flex size-6 items-center justify-center rounded-full
                         border border-edge bg-surface text-sm leading-none text-muted
                         hover:text-danger"
            >
              ×
            </button>
          </li>
        ))}
      </ul>

      <div className="flex items-center gap-2 px-3 pb-2">
        <p className="min-w-0 flex-1 truncate text-xs">{items.map((i) => i.name).join(", ")}</p>
        {multi && (
          <button
            onClick={onOpen}
            aria-label={`Add another ${label.toLowerCase()} piece`}
            className="shrink-0 text-xs font-medium text-accent"
          >
            + Add
          </button>
        )}
      </div>
    </div>
  );
}
