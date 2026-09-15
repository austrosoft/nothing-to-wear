import Link from "next/link";
import OutfitBoard from "@/components/OutfitBoard";
import { OutfitSourceTag } from "@/components/OutfitMeta";
import { toBoardItems, type Outfit } from "@/lib/outfits/repo";

/**
 * One saved look in the gallery.
 *
 * Full-bleed board, then two tight lines of caption — the same shape as
 * `ItemCard`, scaled up to one per row because a flat-lay at half a phone's
 * width is unreadable.
 */
export default function OutfitCard({ outfit }: { outfit: Outfit }) {
  const pieces = outfit.pieces.length;

  return (
    <Link href={`/outfits/${outfit.id}`} className="card block overflow-hidden active:opacity-70">
      <OutfitBoard items={toBoardItems(outfit)} className="rounded-none border-b border-edge" />

      <div className="flex items-center gap-2.5 px-3.5 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-medium leading-tight">{outfit.name}</p>
          <p className="mt-0.5 truncate text-[12px] text-muted">
            {[outfit.occasion, `${pieces} ${pieces === 1 ? "piece" : "pieces"}`]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <OutfitSourceTag source={outfit.source} />
      </div>
    </Link>
  );
}
