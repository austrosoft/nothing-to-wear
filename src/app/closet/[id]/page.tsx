import Link from "next/link";
import DeleteItemButton from "@/components/DeleteItemButton";
import ItemEditor from "@/components/ItemEditor";
import MarkOpened from "@/components/MarkOpened";
import { PageHeader, Screen } from "@/components/PageHeader";
import { imageUrl } from "@/lib/images/url";
import { getItem } from "@/lib/items/repo";
import { currentClosetName } from "@/components/ClosetSwitch";
import { CATEGORY_LABELS, type Category } from "@/lib/taxonomy";

export const dynamic = "force-dynamic";

/**
 * Photo, then the form, then a save button that follows you down it. Delete
 * sits in the header — available, but nowhere near the thing you tap often.
 */
export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const item = await getItem(id);

  /*
   * An explicit screen rather than notFound().
   *
   * This route is force-dynamic and has a loading.tsx, so it streams: the
   * shell — including the skeleton — is already flushed with a 200 by the time
   * the lookup finishes. Calling notFound() at that point cannot change the
   * status and its content never arrived either, leaving the page stuck on
   * "Loading" forever. A garment that is not here rendered a spinner that
   * never resolved.
   *
   * It also says the useful thing. Garments are scoped to a closet now, so the
   * most likely reason you cannot see one is that it lives in the other closet
   * — which a generic 404 would never tell you.
   */
  if (!item) {
    const closet = await currentClosetName();
    return (
      <>
        <PageHeader title="Not here" back={{ href: "/closet" }} />
        <Screen>
          <div className="card mt-3 flex flex-col items-center gap-3 px-6 py-12 text-center">
            <p className="text-[15px] font-medium">This piece isn&apos;t in {closet}.</p>
            <p className="text-[13px] leading-snug text-muted">
              It may have been deleted, or it may belong to your other closet.
            </p>
            <Link href="/closet" className="btn-primary mt-1">
              Back to the closet
            </Link>
          </div>
        </Screen>
      </>
    );
  }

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
        {/*
          Looking at it counts — for an AI label no person has actually read.

          A failed read is excluded: it still has no name, so opening it and
          typing nothing has to leave it in the queue. So is a label she has
          already confirmed or edited, which has nothing left to record.
          `dismissed` is INCLUDED, and that is the point: reading one of the
          ones she cleared in bulk is exactly what should take it off that list,
          and markReviewed only ever moves up the ladder.
        */}
        {item.aiGenerated === 1 &&
          item.labelState === "done" &&
          (item.reviewedVia === null || item.reviewedVia === "dismissed") && (
            <MarkOpened id={item.id} />
          )}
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
