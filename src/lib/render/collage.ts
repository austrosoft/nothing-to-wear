import type { Board, BoardItem, OutfitRenderer, PlacedItem } from "./types";
import type { OutfitSlot } from "@/lib/taxonomy";

type Zone = { x: number; y: number; width: number; height: number; z: number };

/**
 * Lookbook flat-lay: the silhouette reads top-to-bottom down the centre
 * (outerwear beside the top, shoes at the foot) with accessories stacked in a
 * side column. Boxes are percentages of the board so it scales to any width.
 */
const ZONES: Record<OutfitSlot, Zone> = {
  outerwear: { x: 2, y: 8, width: 34, height: 44, z: 1 },
  top: { x: 30, y: 4, width: 40, height: 36, z: 2 },
  dress: { x: 26, y: 4, width: 48, height: 62, z: 2 },
  bottom: { x: 30, y: 38, width: 40, height: 42, z: 1 },
  shoes: { x: 34, y: 79, width: 32, height: 19, z: 3 },
  bag: { x: 70, y: 46, width: 28, height: 28, z: 2 },
  accessory: { x: 72, y: 6, width: 26, height: 18, z: 3 },
  jewelry: { x: 72, y: 24, width: 22, height: 16, z: 3 },
};

/** Beside the body: one piece gets the jacket's place, several share the column. */
const SIDE = { x: 2, y: 4, width: 34, height: 92, z: 1 };

/**
 * Which pieces are drawn beside the body instead of on it.
 *
 * NOTHING IS EVER LEFT OFF THE BOARD (layer-02). This used to drop every top
 * and bottom when there was a dress, so a cardigan saved over a dress was in
 * the outfit and missing from the picture of it. The board has to show the
 * look she built, so a piece that cannot have the centre moves to the side:
 * jackets, open layers, and whatever is worn under or over a dress.
 *
 * A layer with nothing to go over IS the top, and keeps the centre.
 */
function besideBody(items: BoardItem[]): Set<BoardItem> {
  const hasDress = items.some((i) => i.slot === "dress");
  const tops = items.filter((i) => i.slot === "top");
  const base = hasDress ? null : (tops.find((i) => !i.layer) ?? tops[0]);
  return new Set(
    items.filter((i) => {
      if (i.slot === "outerwear") return true;
      if (i.slot === "top") return hasDress || (i.layer && i !== base);
      return i.slot === "bottom" && hasDress;
    }),
  );
}

/** Pieces sharing a zone fan out down it rather than stacking on each other. */
function split(zone: Zone, group: BoardItem[]): PlacedItem[] {
  const height = zone.height / group.length;
  return group.map((item, index) => ({ ...item, ...zone, y: zone.y + height * index, height }));
}

export const collageRenderer: OutfitRenderer = {
  name: "collage",

  layout(items: BoardItem[]): Board {
    const beside = besideBody(items);
    const side = items.filter((i) => beside.has(i));
    // A layer goes over what it is worn with, so it is drawn over it too.
    // Underneath, the dress photo cut a sleeve off and read as the outer piece.
    const placed: PlacedItem[] = split(side.length > 1 ? SIDE : ZONES.outerwear, side).map((p) =>
      p.layer ? { ...p, z: 3 } : p,
    );

    const perSlot = new Map<OutfitSlot, BoardItem[]>();
    for (const item of items) {
      if (!beside.has(item)) perSlot.set(item.slot, [...(perSlot.get(item.slot) ?? []), item]);
    }
    for (const [slot, group] of perSlot) placed.push(...split(ZONES[slot], group));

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
