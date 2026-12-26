/**
 * The seam between "which garments make up this outfit" and "what it looks
 * like on screen". Everything that displays an outfit consumes a `Board`;
 * nothing consumes a renderer's internals.
 *
 * v1 ships `collage`, which arranges the garment cutouts like a lookbook
 * flat-lay. A photoreal try-on engine becomes a second `OutfitRenderer` whose
 * `render()` returns an image instead of a layout — callers don't change.
 */
import type { OutfitSlot } from "@/lib/taxonomy";

export interface BoardItem {
  itemId: string;
  /** Image to draw. Prefer the cutout rendition. */
  imageId: string | null;
  slot: OutfitSlot;
  /** Worn open over the rest (`isLayer`): a cardigan. Required, so no screen can forget it. */
  layer: boolean;
  name: string;
  styleNote?: string | null;
}

/** Position and size as percentages of the board, so it scales to any width. */
export interface PlacedItem extends BoardItem {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Higher draws on top. */
  z: number;
}

export interface Board {
  /** Aspect ratio the placements assume, e.g. 3/4. */
  aspectRatio: number;
  placed: PlacedItem[];
}

export interface OutfitRenderer {
  name: string;
  /** Arrange items into a board. Pure — no I/O, safe to call during render. */
  layout(items: BoardItem[]): Board;
}
