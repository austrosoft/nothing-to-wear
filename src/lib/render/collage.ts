import type { Board, BoardItem, OutfitRenderer, PlacedItem } from "./types";
import type { OutfitSlot } from "@/lib/taxonomy";

/**
 * Lookbook flat-lay: the silhouette reads top-to-bottom down the centre
 * (outerwear beside the top, shoes at the foot) with accessories stacked in a
 * side column. Boxes are percentages of the board so it scales to any width.
 */
const ZONES: Record<OutfitSlot, { x: number; y: number; width: number; height: number; z: number }> = {
  outerwear: { x: 2, y: 8, width: 34, height: 44, z: 1 },
  top: { x: 30, y: 4, width: 40, height: 36, z: 2 },
  dress: { x: 26, y: 4, width: 48, height: 62, z: 2 },
  bottom: { x: 30, y: 38, width: 40, height: 42, z: 1 },
  shoes: { x: 34, y: 79, width: 32, height: 19, z: 3 },
  bag: { x: 70, y: 46, width: 28, height: 28, z: 2 },
  accessory: { x: 72, y: 6, width: 26, height: 18, z: 3 },
  jewelry: { x: 72, y: 24, width: 22, height: 16, z: 3 },
};

/** A dress occupies the space a top and bottom would share. */
function resolveOverlaps(items: BoardItem[]): BoardItem[] {
  const hasDress = items.some((i) => i.slot === "dress");
  return hasDress ? items.filter((i) => i.slot !== "top" && i.slot !== "bottom") : items;
}

export const collageRenderer: OutfitRenderer = {
  name: "collage",

  layout(items: BoardItem[]): Board {
    const visible = resolveOverlaps(items);
    const placed: PlacedItem[] = [];

    // Slots that can hold several pieces fan out down their column rather than
    // stacking on top of each other.
    const perSlot = new Map<OutfitSlot, BoardItem[]>();
    for (const item of visible) {
      perSlot.set(item.slot, [...(perSlot.get(item.slot) ?? []), item]);
    }

    for (const [slot, group] of perSlot) {
      const zone = ZONES[slot];
      if (!zone) continue;

      group.forEach((item, index) => {
        if (group.length === 1) {
          placed.push({ ...item, ...zone });
          return;
        }
        // Split the zone vertically among the pieces sharing it.
        const height = zone.height / group.length;
        placed.push({
          ...item,
          x: zone.x,
          y: zone.y + height * index,
          width: zone.width,
          height,
          z: zone.z,
        });
      });
    }

    return { aspectRatio: 3 / 4, placed: placed.sort((a, b) => a.z - b.z) };
  },
};

const RENDERERS: Record<string, OutfitRenderer> = {
  collage: collageRenderer,
};

/**
 * The active renderer. `CLOTHER_RENDERER` switches it; a photoreal try-on
 * engine registers here and everything downstream picks it up unchanged.
 */
export function getRenderer(name = process.env.CLOTHER_RENDERER ?? "collage"): OutfitRenderer {
  return RENDERERS[name] ?? collageRenderer;
}
