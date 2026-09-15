import Link from "next/link";
import { imageUrl } from "@/lib/storage/images";
import { CATEGORY_LABELS, type Category } from "@/lib/taxonomy";
import type { Item } from "@/lib/items/repo";

export default function ItemCard({ item }: { item: Item }) {
  const imageId = item.primaryImageId ?? item.imageIds[0];

  return (
    <Link
      href={`/closet/${item.id}`}
      className="card group overflow-hidden transition-shadow hover:shadow-md"
    >
      <div className="cutout-bg relative aspect-square">
        {imageId ? (
          // Plain <img>: renditions are already sized and encoded by sharp, so
          // the Next image optimizer would add a hop without adding anything —
          // and it refuses to optimize local IPs, which is how the phone connects.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl(imageId, "cutout")}
            alt={item.name}
            loading="lazy"
            className="size-full object-contain p-2"
          />
        ) : (
          <div className="flex size-full items-center justify-center text-sm text-muted">
            No photo
          </div>
        )}
        {item.aiGenerated === 1 && (
          <span className="absolute left-2 top-2 rounded-full bg-accent px-2 py-0.5 text-[11px] font-medium text-accent-ink">
            Needs review
          </span>
        )}
      </div>

      <div className="space-y-1 p-3">
        <p className="truncate text-sm font-medium">{item.name}</p>
        <p className="truncate text-xs text-muted">
          {[CATEGORY_LABELS[item.category as Category], item.brand].filter(Boolean).join(" · ")}
        </p>
        {item.colors.length > 0 && (
          <div className="flex gap-1 pt-1">
            {item.colors.slice(0, 4).map((c, i) => (
              <span
                key={`${c.hex}-${i}`}
                title={c.name}
                className="size-3 rounded-full border border-edge"
                style={{ backgroundColor: c.hex }}
              />
            ))}
          </div>
        )}
      </div>
    </Link>
  );
}
