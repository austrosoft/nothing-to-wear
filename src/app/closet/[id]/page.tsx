import Link from "next/link";
import DeleteItemButton from "@/components/DeleteItemButton";
import ItemEditor from "@/components/ItemEditor";
import MarkOpened from "@/components/MarkOpened";
import PhotoManager from "@/components/PhotoManager";
import { PageHeader, Screen } from "@/components/PageHeader";
import { getItem } from "@/lib/items/repo";
import { currentClosetName } from "@/components/ClosetSwitch";
import { isAIConfigured } from "@/lib/ai/client";
import { CATEGORY_LABELS, CATEGORY_TO_SLOT, type Category } from "@/lib/taxonomy";
import { stylistKeepHref } from "@/lib/ai/stylist-alpha-types";
import { closetHref } from "@/lib/closet-return";

export const dynamic = "force-dynamic";

/**
 * Photo, then the form, then a save button that follows you down it. Delete
 * sits in the header — available, but nowhere near the thing you tap often.
 */
export default async function ItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string }>;
}) {
  const { id } = await params;
  const back = closetHref((await searchParams).from);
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
        <PageHeader title="Not here" back={{ href: back }} />
        <Screen>
          <div className="card mt-3 flex flex-col items-center gap-3 px-6 py-12 text-center">
            <p className="text-[15px] font-medium">This piece isn&apos;t in {closet}.</p>
            <p className="text-[13px] leading-snug text-muted">
              It may have been deleted, or it may belong to your other closet.
            </p>
            <Link href={back} className="btn-primary mt-1">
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
        back={{ href: back, label: "Back to closet" }}
        action={<DeleteItemButton id={item.id} name={item.name} returnTo={back} />}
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
        {/*
          `endorsed` is what makes the re-read warning specific rather than the
          kind people click through. `edited` and `confirmed` mean a human
          wrote or agreed with these labels and has something to lose;
          `opened`, `dismissed` and null do not. That distinction is the whole
          reason `reviewed_via` exists.
        */}
        <PhotoManager
          itemId={item.id}
          itemName={item.name}
          photos={photos}
          endorsed={item.reviewedVia === "edited" || item.reviewedVia === "confirmed"}
          aiConfigured={isAIConfigured()}
        />

        {/*
          complete-01: "from the closet, picking a garment also gets you
          there" — the stylist, with this piece kept in every look. Tinted:
          Save changes is this page's one solid action. Only where the stylist
          could use it: owned (it dresses from the wardrobe, not the wishlist),
          a category with an outfit slot, and read (an unlabelled piece is not
          in its catalogue, so the keep would silently do nothing).
        */}
        {item.status === "owned" &&
          item.labelState === "done" &&
          CATEGORY_TO_SLOT[item.category as Category] && (
            <Link
              href={stylistKeepHref([item.id])}
              data-testid="style-this-piece"
              className="mt-3 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] px-4 text-[15px] font-semibold text-accent active:opacity-70"
            >
              <span aria-hidden>✦</span> Style this piece
            </Link>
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
