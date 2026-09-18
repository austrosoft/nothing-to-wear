import Link from "next/link";
import { imageUrl } from "@/lib/images/url";
import { CATEGORY_LABELS, type Category } from "@/lib/taxonomy";
import type { Item } from "@/lib/items/repo";

/**
 * Two of these fit across a 430px screen. The text block is two tight lines —
 * every extra line costs a whole row of the grid.
 */
export default function ItemCard({ item }: { item: Item }) {
  const imageId = item.primaryImageId ?? item.imageIds[0];

  return (
    <Link href={`/closet/${item.id}`} className="card block overflow-hidden active:opacity-70">
      <div className="relative aspect-square bg-sunk">
        {imageId ? (
          // Plain <img>: renditions are already sized and encoded by sharp, and
          // the Next optimizer refuses local IPs — which is how the phone connects.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl(imageId, "card")}
            alt=""
            loading="lazy"
            className="size-full object-contain p-1.5"
          />
        ) : (
          <div className="flex size-full items-center justify-center text-[12px] text-muted">
            No photo
          </div>
        )}
        {/*
          * Three states, one badge slot, in priority order. A garment being read
          * is the most interesting thing the card can say — it is the reason she
          * can walk away from the wardrobe instead of watching a spinner — so it
          * outranks "check this label", which outranks nothing at all.
          */}
        {item.labelState === "pending" ? (
          <span className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded-full bg-ink/80 px-2 py-0.5 text-[11px] font-semibold text-canvas backdrop-blur-sm">
            <span className="size-1.5 animate-pulse rounded-full bg-canvas" aria-hidden />
            Reading
          </span>
        ) : item.labelState === "failed" ? (
          <span className="absolute left-1.5 top-1.5 rounded-full bg-danger px-2 py-0.5 text-[11px] font-semibold text-white">
            Needs you
          </span>
        ) : item.aiGenerated === 1 ? (
          <span className="absolute left-1.5 top-1.5 rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-accent-ink">
            Check
          </span>
        ) : null}
      </div>

      <div className="px-2.5 py-2">
        <p
          className={`truncate text-[13px] font-medium leading-tight ${
            item.labelState === "pending" ? "text-muted" : ""
          }`}
        >
          {item.labelState === "pending" ? "Reading the photo…" : item.name}
        </p>
        <div className="mt-1 flex items-center gap-1.5">
          {item.colors.slice(0, 3).map((c, i) => (
            <span
              key={`${c.hex}-${i}`}
              title={c.name}
              className="size-2.5 shrink-0 rounded-full ring-1 ring-black/10"
              style={{ backgroundColor: c.hex }}
            />
          ))}
          <span className="truncate text-[11px] text-muted">
            {CATEGORY_LABELS[item.category as Category]}
          </span>
        </div>
      </div>
    </Link>
  );
}
