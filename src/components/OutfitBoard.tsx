import type React from "react";
import { getRenderer } from "@/lib/render/collage";
import type { BoardItem, PlacedItem } from "@/lib/render/types";
// From `@/lib/images/url`, never `@/lib/storage/images`: the storage module
// pulls in sharp (→ detect-libc → `child_process`), which breaks the browser
// bundle as soon as a client component renders a board — and the mix & match
// builder does exactly that. Only `next build` catches it; tsc and eslint don't.
import { imageUrl } from "@/lib/images/url";
import { CATEGORY_LABELS } from "@/lib/taxonomy";

/**
 * Draws an outfit as a lookbook flat-lay.
 *
 * Layout is entirely the renderer's business — this component only paints the
 * `Board` it gets back, so the photoreal try-on engine can replace `collage`
 * without touching any UI. Pure and server-safe: no state, no effects, no
 * browser APIs, so a server page and a client builder can both render it.
 *
 * Deliberately no decorative tilt on the pieces: a tilt would be layout, and
 * layout belongs behind the seam.
 */
export default function OutfitBoard({
  items,
  className,
  variant = "card",
}: {
  items: BoardItem[];
  className?: string;
  /**
   * The rendition each piece is drawn from. `card` suits a full-width board;
   * a thumbnail-sized board (the outfits beta's list, ~104px wide) asks for
   * `chip`, or every piece is several times the pixels its box can show.
   */
  variant?: "card" | "chip";
}): React.ReactElement {
  const board = getRenderer().layout(items);

  return (
    <div
      className={`@container relative w-full overflow-hidden rounded-2xl bg-sunk ${className ?? ""}`}
      style={{ aspectRatio: String(board.aspectRatio) }}
    >
      {/* A soft pool of light so the cutouts read as lying on a surface. */}
      <div
        aria-hidden
        className="absolute inset-0"
        style={{
          backgroundImage:
            "radial-gradient(85% 65% at 50% 32%, color-mix(in srgb, var(--surface) 96%, transparent), transparent 72%)",
        }}
      />

      {board.placed.length === 0 ? (
        <EmptyBoard />
      ) : (
        board.placed.map((piece, index) => (
          <Piece key={`${piece.itemId}-${piece.slot}-${index}`} piece={piece} variant={variant} />
        ))
      )}
    </div>
  );
}

function Piece({ piece, variant }: { piece: PlacedItem; variant: "card" | "chip" }) {
  return (
    <div
      className="absolute"
      style={{
        left: `${piece.x}%`,
        top: `${piece.y}%`,
        width: `${piece.width}%`,
        height: `${piece.height}%`,
        zIndex: piece.z,
      }}
      title={piece.styleNote ? `${piece.name} — ${piece.styleNote}` : piece.name}
    >
      {piece.imageId ? (
        // Plain <img>: renditions are already sized and encoded by sharp, and
        // the Next optimizer refuses local IPs, which is how the phone connects.
        // The cutout route falls back to the full photo when no cut exists.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageUrl(piece.imageId, variant)}
          alt={piece.name}
          loading="lazy"
          className="size-full object-contain"
          // drop-shadow follows the alpha channel, so a cutout casts a shadow
          // in the shape of the garment rather than of its bounding box.
          style={{ filter: "drop-shadow(0 6px 10px rgb(0 0 0 / 0.22))" }}
        />
      ) : (
        <Placeholder name={piece.name} slot={piece.slot} />
      )}
    </div>
  );
}

/** A piece with no photo still has to hold its place in the look. */
function Placeholder({ name, slot }: { name: string; slot: PlacedItem["slot"] }) {
  return (
    <div className="flex size-full flex-col items-center justify-center gap-1 overflow-hidden rounded-xl border border-dashed border-edge bg-surface/60 px-2 text-center">
      <span
        className="uppercase tracking-wide text-muted"
        style={{ fontSize: "min(2.6cqw, 10px)", lineHeight: 1.4 }}
      >
        {CATEGORY_LABELS[slot]}
      </span>
      <span
        className="line-clamp-2 font-medium text-ink"
        style={{ fontSize: "min(3.4cqw, 13px)", lineHeight: 1.3 }}
      >
        {name}
      </span>
    </div>
  );
}

function EmptyBoard() {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 px-4 text-center">
      <p className="font-medium text-muted" style={{ fontSize: "min(4cqw, 14px)" }}>
        Nothing on the board
      </p>
      <p className="text-muted/80" style={{ fontSize: "min(3.2cqw, 12px)" }}>
        Add pieces and the look appears here.
      </p>
    </div>
  );
}
