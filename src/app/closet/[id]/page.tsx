import Link from "next/link";
import { notFound } from "next/navigation";
import ItemEditor from "@/components/ItemEditor";
import { getItem } from "@/lib/items/repo";
import { imageUrl } from "@/lib/storage/images";

export const dynamic = "force-dynamic";

export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const item = await getItem(id);
  if (!item) notFound();

  const photos = item.imageIds.length
    ? item.imageIds
    : item.primaryImageId
      ? [item.primaryImageId]
      : [];

  return (
    <div className="space-y-5">
      <Link href="/closet" className="text-sm text-muted hover:text-ink">
        ← Closet
      </Link>

      <div className="grid gap-6 md:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className="space-y-3">
          {photos.map((imageId) => (
            <div key={imageId} className="card cutout-bg overflow-hidden">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={imageUrl(imageId, "cutout")}
                alt={item.name}
                className="aspect-square w-full object-contain p-3"
              />
            </div>
          ))}
          {photos.length === 0 && (
            <div className="card px-4 py-10 text-center text-sm text-muted">No photo</div>
          )}
        </div>

        <div className="card p-4">
          {item.aiGenerated === 1 && (
            <p className="mb-4 rounded-lg bg-sunk px-3 py-2 text-sm text-muted">
              These details came from the photo. Check them and save to confirm.
            </p>
          )}
          <ItemEditor item={item} />
        </div>
      </div>
    </div>
  );
}
