import Link from "next/link";
import OutfitBoard from "@/components/OutfitBoard";
import { OutfitSourceTag } from "@/components/OutfitMeta";
import { toBoardItems, type Outfit } from "@/lib/outfits/repo";

/** One saved look in the gallery: its board, its name, and where it came from. */
export default function OutfitCard({ outfit }: { outfit: Outfit }) {
  const pieces = outfit.pieces.length;

  return (
    <Link
      href={`/outfits/${outfit.id}`}
      className="card group overflow-hidden transition-shadow hover:shadow-md"
    >
      <OutfitBoard items={toBoardItems(outfit)} className="rounded-none border-b border-edge" />

      <div className="space-y-1 p-3">
        <p className="truncate text-sm font-medium">{outfit.name}</p>
        <p className="truncate text-xs text-muted">
          {[outfit.occasion, `${pieces} ${pieces === 1 ? "piece" : "pieces"}`]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <div className="pt-1">
          <OutfitSourceTag source={outfit.source} />
        </div>
      </div>
    </Link>
  );
}
