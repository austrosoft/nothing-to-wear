import { notFound } from "next/navigation";
import { PageHeader, Screen } from "@/components/PageHeader";
import SuitcaseView from "@/components/outfits-beta/SuitcaseView";
import SuitcaseEdit from "@/components/outfits-beta/SuitcaseEdit";
import { getSuitcase, loadBeta } from "@/lib/outfits/suitcases";
import { CATEGORIES, CATEGORY_LABELS } from "@/lib/taxonomy";
import type { PackGroup } from "@/components/outfits-beta/SuitcaseView";

export const dynamic = "force-dynamic";

/**
 * One suitcase: its looks, and the pack list — the unique pieces across those
 * looks, by category, each ticked off as it goes in the bag. Ticks are stored
 * per suitcase in the database, so they survive a reload and a second device.
 *
 * Another closet's suitcase is notFound(), never a 403: the id must not be
 * confirmed as real.
 */
export default async function SuitcasePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ view?: string }>;
}) {
  const { id } = await params;
  const { view } = await searchParams;
  const suitcase = await getSuitcase(id);
  if (!suitcase) notFound();

  const { looks: all, suitcases } = await loadBeta();
  const byId = new Map(all.map((l) => [l.id, l]));
  const looks = suitcase.outfitIds.map((oid) => byId.get(oid)).filter((l) => l !== undefined);
  const suitcaseNames = Object.fromEntries(suitcases.map((s) => [s.id, s.name]));

  // The pack list: every piece once, counted by how many looks use it.
  const pieces = new Map<string, PackGroup["pieces"][number] & { category: string }>();
  for (const look of looks) {
    for (const p of look.pieces) {
      const seen = pieces.get(p.itemId);
      if (seen) seen.looks += 1;
      else pieces.set(p.itemId, { itemId: p.itemId, name: p.name, brand: p.brand, imageId: p.imageId, looks: 1, category: p.category });
    }
  }
  // Down the body, the way a bag is packed and the board is drawn; anything
  // else after, in taxonomy order.
  const order = [
    "outerwear", "top", "dress", "bottom", "shoes", "bag", "accessory", "jewelry",
    ...CATEGORIES.filter((c) => !["outerwear", "top", "dress", "bottom", "shoes", "bag", "accessory", "jewelry"].includes(c)),
  ] as (typeof CATEGORIES)[number][];
  const groups: PackGroup[] = order.map((c) => ({
    label: CATEGORY_LABELS[c],
    pieces: [...pieces.values()].filter((p) => p.category === c).sort((a, b) => b.looks - a.looks || a.name.localeCompare(b.name)),
  })).filter((g) => g.pieces.length > 0);

  const n = looks.length;
  return (
    <>
      <PageHeader
        title={suitcase.name}
        subtitle={n === 0 ? "Empty" : `${n} ${n === 1 ? "look" : "looks"} · ${pieces.size} ${pieces.size === 1 ? "piece" : "pieces"}`}
        back={{ href: "/outfits/beta?tab=suitcases", label: "Back to suitcases" }}
        action={<SuitcaseEdit id={suitcase.id} name={suitcase.name} />}
      />
      <Screen>
        <SuitcaseView
          suitcaseId={suitcase.id}
          looks={looks}
          allLooks={all}
          suitcaseNames={suitcaseNames}
          groups={groups}
          packed={suitcase.packed}
          initialView={view === "pack" ? "pack" : "looks"}
        />
      </Screen>
    </>
  );
}
