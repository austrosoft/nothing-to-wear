import { notFound } from "next/navigation";
import OutfitBuilder, { type RecentLook } from "./OutfitBuilder";
import { getOutfit, listOutfits } from "@/lib/outfits/repo";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Mix & match — Nothing to Wear",
};

interface Props {
  searchParams: Promise<{ outfit?: string }>;
}

export default async function BuildPage({ searchParams }: Props) {
  const { outfit: outfitId } = await searchParams;

  const [editing, saved] = await Promise.all([
    outfitId ? getOutfit(outfitId) : Promise.resolve(null),
    // Active only (the default): "recent looks" are shortcuts to build from,
    // and an archived look is one she said she does not want offered.
    listOutfits(12),
  ]);

  if (outfitId && !editing) notFound();

  // Only the headline of each saved look crosses to the client — the full
  // outfits carry every garment they contain, which is a lot of JSON for a row
  // of shortcuts.
  const recent: RecentLook[] = saved.map((outfit) => ({
    id: outfit.id,
    name: outfit.name,
    occasion: outfit.occasion,
    pieces: outfit.pieces.length,
  }));

  // Opening a different look is a fresh build, not an edit of the last one:
  // the key drops the old draft rather than leaving half of it behind.
  return <OutfitBuilder key={editing?.id ?? "new"} outfit={editing} recent={recent} />;
}
