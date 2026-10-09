import { PageHeader, Screen } from "@/components/PageHeader";
import { formatOutfitDate } from "@/components/OutfitMeta";
import { ArchiveList, type ArchivedLook } from "@/components/OutfitArchive";
import { PUT_AWAY_MEANS } from "@/lib/outfits/source";
import { listOutfits } from "@/lib/outfits/repo";

export const dynamic = "force-dynamic";

/**
 * Outfits she has put away. Nothing here is deleted — each row is one tap
 * from being back in the list, with its wears and notes as they were.
 */
export default async function OutfitArchivePage() {
  const archived = await listOutfits(500, "archived");

  // Only the headline of each look crosses to the client, not every garment.
  const looks: ArchivedLook[] = archived.map((outfit) => ({
    id: outfit.id,
    name: outfit.name,
    since: formatOutfitDate(outfit.archivedAt ?? outfit.updatedAt),
    pieces: outfit.pieces.length,
    imageIds: outfit.pieces
      .map((p) => p.item.primaryImageId ?? p.item.imageIds[0])
      .filter((id): id is string => Boolean(id))
      .slice(0, 3),
  }));

  return (
    <>
      <PageHeader
        title="Put away"
        subtitle={`${looks.length} ${looks.length === 1 ? "look" : "looks"}`}
        back={{ href: "/outfits", label: "Back to outfits" }}
      />
      <Screen>
        {/* What this list IS, in one line (outfit-edit-01): put away is not
            deleted, and delete is not here. */}
        <p className="mb-3 text-[13px] leading-snug text-muted" data-testid="put-away-means">
          {PUT_AWAY_MEANS}
        </p>
        <ArchiveList looks={looks} />
      </Screen>
    </>
  );
}
