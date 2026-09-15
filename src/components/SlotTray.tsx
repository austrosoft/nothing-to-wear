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

/**
 * Eight slots as one glance: a 4-across grid of squares, two rows, ~230px tall
 * on a 430px screen. The old tray was two-across cards with a caption each and
 * ran past the fold — you scrolled to find out you owned a bag slot.
 *
 * Every tile is ~93px, so the primary gesture is enormous; the remove button
 * keeps a 44px hit box tucked into the tile's top-right corner.
 */
export default function SlotTray({ slots, onOpenSlot, onRemove }: SlotTrayProps) {
  // The collage renderer drops top and bottom when a dress is present, so the
  // tray dims them rather than letting the board quietly ignore two pieces.
  const hasDress = slots.dress.length > 0;

  return (
    <div className="grid grid-cols-4 gap-2">
      {OUTFIT_SLOTS.map((slot) => (
        <SlotTile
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

function SlotTile({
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
  const lead = items[0];
  const filled = Boolean(lead);
  const imageId = lead ? (lead.primaryImageId ?? lead.imageIds[0]) : undefined;

  return (
    <div className={`relative ${eclipsed ? "opacity-45" : ""}`}>
      <button
        onClick={onOpen}
        aria-label={
          filled
            ? `${label}: ${items.map((i) => i.name).join(", ")}. Swap`
            : `Add ${label.toLowerCase()}`
        }
        className={`relative block aspect-square w-full overflow-hidden rounded-2xl border
                    transition-colors active:scale-[0.97] ${
                      filled
                        ? "cutout-bg border-accent"
                        : "border-dashed border-edge bg-surface text-muted active:bg-sunk"
                    }`}
      >
        {filled ? (
          imageId ? (
            // Plain <img>: the cutout rendition is already sized, and the Next
            // optimizer refuses local IPs — which is how the phone connects.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={imageUrl(imageId, "cutout")}
              alt=""
              loading="lazy"
              className="size-full object-contain p-1"
            />
          ) : (
            <span className="flex size-full items-center justify-center px-1 text-center text-[11px] leading-tight text-muted">
              {lead?.name}
            </span>
          )
        ) : (
          <span className="flex size-full items-center justify-center" aria-hidden>
            <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round">
              <path d="M12 6v12M6 12h12" />
            </svg>
          </span>
        )}

        {items.length > 1 && (
          <span className="absolute bottom-1 left-1 rounded-full bg-accent px-1.5 text-[11px] font-semibold leading-[18px] text-accent-ink">
            +{items.length - 1}
          </span>
        )}
      </button>

      {filled && lead && (
        // 44px of hit box in the corner, a 22px dot of ink. The rest of the
        // tile — four fifths of it — still opens the picker.
        <button
          onClick={() => onRemove(lead.id)}
          aria-label={`Remove ${lead.name}`}
          className="tap absolute right-0 top-0 flex items-start justify-end p-1"
        >
          <span className="flex size-[22px] items-center justify-center rounded-full border border-edge bg-canvas text-[15px] leading-none text-muted">
            ×
          </span>
        </button>
      )}

      <p
        className={`mt-1 truncate text-center text-[11px] font-medium tracking-wide ${
          filled ? "text-ink" : "text-muted"
        }`}
      >
        {multi && !filled ? `${label}+` : label}
      </p>
    </div>
  );
}
