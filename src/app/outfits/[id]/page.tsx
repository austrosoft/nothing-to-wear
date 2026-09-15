import Link from "next/link";
import { notFound } from "next/navigation";
import OutfitBoard from "@/components/OutfitBoard";
import { formatOutfitDate, OutfitSourceTag, wearSummary } from "@/components/OutfitMeta";
import { getOutfit, toBoardItems, type Outfit } from "@/lib/outfits/repo";
import { imageUrl } from "@/lib/images/url";
import { CATEGORY_LABELS, OUTFIT_SLOTS } from "@/lib/taxonomy";

export const dynamic = "force-dynamic";

export default async function OutfitPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const outfit = await getOutfit(id);
  if (!outfit) notFound();

  // Read the pieces down the body the way the board draws them.
  const pieces = [...outfit.pieces].sort(
    (a, b) => OUTFIT_SLOTS.indexOf(a.slot) - OUTFIT_SLOTS.indexOf(b.slot),
  );
  const worn = wearSummary(outfit.wearCount, outfit.lastWornAt);

  return (
    <div className="space-y-5">
      <Link href="/outfits" className="text-sm text-muted hover:text-ink">
        ← Outfits
      </Link>

      <div className="grid items-start gap-6 md:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        {/* The board stays in view while the pieces are read down the side. */}
        <div className="md:sticky md:top-20">
          <OutfitBoard items={toBoardItems(outfit)} className="border border-edge" />
        </div>

        <div className="space-y-4 md:max-w-xl">
          <div className="space-y-2">
            <h1 className="text-2xl font-semibold tracking-tight">{outfit.name}</h1>
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
              <OutfitSourceTag source={outfit.source} />
              {outfit.occasion && <span>{outfit.occasion}</span>}
              <span>·</span>
              <span>Saved {formatOutfitDate(outfit.createdAt)}</span>
            </div>
            {worn && <p className="text-sm text-muted">{worn}</p>}
          </div>

          {outfit.rationale && (
            <div className="card space-y-1 p-4">
              <p className="label mb-0">Why this works</p>
              <p className="text-sm leading-relaxed">{outfit.rationale}</p>
            </div>
          )}

          {outfit.notes && <p className="text-sm text-muted">{outfit.notes}</p>}

          <div className="space-y-2">
            {pieces.length > 0 && (
              <p className="label">
                {pieces.length} {pieces.length === 1 ? "piece" : "pieces"}
              </p>
            )}
            {pieces.length === 0 ? (
              // Either nothing was ever added, or the pieces have since left
              // the closet — the repo drops those rather than showing a gap.
              <p className="text-sm text-muted">No pieces in this look.</p>
            ) : (
              <ul className="space-y-2">
                {pieces.map((piece) => (
                  <PieceRow key={`${piece.itemId}-${piece.slot}`} piece={piece} />
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function PieceRow({ piece }: { piece: Outfit["pieces"][number] }) {
  const imageId = piece.item.primaryImageId ?? piece.item.imageIds[0];

  return (
    <li>
      <Link
        href={`/closet/${piece.itemId}`}
        className="card flex items-center gap-3 p-2 transition-colors hover:bg-sunk"
      >
        <div className="cutout-bg size-14 shrink-0 overflow-hidden rounded-xl">
          {imageId ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={imageUrl(imageId, "cutout")}
              alt={piece.item.name}
              loading="lazy"
              className="size-full object-contain p-1"
            />
          ) : (
            <div className="flex size-full items-center justify-center text-[10px] text-muted">
              No photo
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{piece.item.name}</p>
          <p className="truncate text-xs text-muted">
            {[CATEGORY_LABELS[piece.slot], piece.item.brand].filter(Boolean).join(" · ")}
          </p>
          {piece.styleNote && (
            <p className="mt-0.5 text-xs italic text-muted">{piece.styleNote}</p>
          )}
        </div>
      </Link>
    </li>
  );
}
