import { notFound } from "next/navigation";
import DeleteItemButton from "@/components/DeleteItemButton";
import ItemEditor from "@/components/ItemEditor";
import { PageHeader, Screen } from "@/components/PageHeader";
import { imageUrl } from "@/lib/images/url";
import { getItem } from "@/lib/items/repo";
import { CATEGORY_LABELS, type Category } from "@/lib/taxonomy";

export const dynamic = "force-dynamic";

/**
 * Photo, then the form, then a save button that follows you down it. Delete
 * sits in the header — available, but nowhere near the thing you tap often.
 */
export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const item = await getItem(id);
  if (!item) notFound();

  const photos = item.imageIds.length
    ? item.imageIds
    : item.primaryImageId
      ? [item.primaryImageId]
      : [];

  const subtitle = [CATEGORY_LABELS[item.category as Category], item.brand]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <PageHeader
        title={item.name}
        subtitle={subtitle}
        back={{ href: "/closet", label: "Back to closet" }}
        action={<DeleteItemButton id={item.id} name={item.name} />}
      />

      <Screen>
        {photos.length === 0 ? (
          <div className="card px-4 py-10 text-center text-[13px] text-muted">No photo</div>
        ) : photos.length === 1 ? (
          <Photo id={photos[0]} alt={item.name} className="h-[260px] w-full" />
        ) : (
          <div className="scroll-row py-0.5">
            {photos.map((imageId) => (
              <Photo
                key={imageId}
                id={imageId}
                alt={item.name}
                className="h-[240px] w-[78vw] max-w-[320px]"
              />
            ))}
          </div>
        )}

        {item.aiGenerated === 1 && (
          <p className="mt-3 rounded-xl bg-sunk px-3.5 py-2.5 text-[13px] leading-snug">
            Claude read these details off the photo. Check them, then save to confirm.
          </p>
        )}

        <div className="mt-4">
          <ItemEditor item={item} />
        </div>
      </Screen>
    </>
  );
}

function Photo({ id, alt, className }: { id: string; alt: string; className: string }) {
  return (
    <div className={`card cutout-bg overflow-hidden ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={imageUrl(id, "detail")} alt={alt} className="size-full object-contain p-2" />
    </div>
  );
}
