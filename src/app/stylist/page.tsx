import Link from "next/link";
import { PageHeader, Screen } from "@/components/PageHeader";
import { isAIConfigured } from "@/lib/ai/client";
import { listItems } from "@/lib/items/repo";
import AlphaHost from "@/components/stylist-alpha/AlphaHost";
import { estimateSeconds } from "@/lib/ai/stylist-alpha";
import { MAX_LINK_KEEPS, type KeptPiece } from "@/lib/ai/stylist-alpha-types";
import { CATEGORY_TO_SLOT, slotLimit, type Category, type OutfitSlot } from "@/lib/taxonomy";
import type { Item } from "@/lib/items/repo";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Stylist · Nothing to Wear",
  description: "Describe a vibe and get outfits from the clothes you already own.",
};

export default async function StylistPage({
  searchParams,
}: {
  searchParams: Promise<{ keep?: string | string[] }>;
}) {
  // Owned only, deliberately: the stylist dresses you from what is in the
  // wardrobe, not from what you archived or put on a wishlist.
  const owned = await listItems({ status: "owned", labelledOnly: true });
  const keeps = linkKeeps((await searchParams).keep, owned);

  /*
   * ONE STYLIST (alpha-13 f). Dominik, 30 Sep: "we can remove this as beta.
   * This is now the official screen... we're ready for this to be prime
   * time." The switch is gone and every account gets this one, including
   * accounts that had switched back. The classic workbench has since been
   * deleted: "you can remove the old thing."
   */
  const wearCounts = {
    any: owned.length,
    // The same rule the stylist applies: Anytime counts for both.
    work: owned.filter((i) => (i.wearType ?? "anytime") !== "non_work").length,
    non_work: owned.filter((i) => (i.wearType ?? "anytime") !== "work").length,
    // Only work and non_work are ever hers alone (Anytime is also the default),
    // so these are the garments she has actually tagged.
    tagged: {
      // Since 022 an untouched garment is Not for work, so Work is usable once
      // anything is Work only or Anytime.
      work: owned.filter((i) => i.wearType === "work" || i.wearType === "anytime").length,
      non_work: owned.filter((i) => (i.wearType ?? "non_work") !== "work").length,
    },
  };

  return (
    <>
      <PageHeader title="Stylist" subtitle="Dressed from what you own" />
      <Screen>
        {owned.length > 0 ? (
          <AlphaHost
            aiConfigured={isAIConfigured()}
            boot={{
              spreadSeconds: estimateSeconds("spread"),
              roundSeconds: estimateSeconds("round"),
              wearCounts,
              keeps,
            }}
          />
        ) : (
          <EmptyCloset />
        )}
      </Screen>
    </>
  );
}

/**
 * complete-01: `?keep=a,b` from Mix & match or a garment page. Checked against
 * THIS account's owned, labelled garments — the same list the stylist draws
 * from — so a foreign, deleted, archived or unread id is dropped without a
 * word: there is nothing she could do about it, and saying so would confirm
 * someone else's id exists. One piece per single slot, first wins, because two
 * kept tops make every look the code would reject.
 */
function linkKeeps(raw: string | string[] | undefined, owned: Item[]): KeptPiece[] {
  const ids = (Array.isArray(raw) ? raw.join(",") : (raw ?? ""))
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean)
    .slice(0, MAX_LINK_KEEPS * 2);
  const byId = new Map(owned.map((i) => [i.id, i]));
  const taken = new Map<OutfitSlot, number>();
  const keeps: KeptPiece[] = [];
  for (const id of ids) {
    const item = byId.get(id);
    const slot = item ? CATEGORY_TO_SLOT[item.category as Category] : null;
    if (!item || !slot || keeps.some((k) => k.itemId === id)) continue;
    if ((taken.get(slot) ?? 0) >= slotLimit(slot)) continue;
    taken.set(slot, (taken.get(slot) ?? 0) + 1);
    keeps.push({ itemId: item.id, name: item.name, imageId: item.primaryImageId ?? item.imageIds[0] ?? null, slot });
    if (keeps.length >= MAX_LINK_KEEPS) break;
  }
  return keeps;
}

function EmptyCloset() {
  return (
    <div className="card flex flex-col items-center gap-3 px-6 py-12 text-center">
      <p className="text-[15px] font-medium">Nothing to dress you in yet.</p>
      <p className="max-w-[17rem] text-[13px] leading-relaxed text-muted">
        The stylist only suggests clothes you actually own, so it needs a closet to work from.
        Photograph a few tops, a few bottoms and a pair of shoes, then come back.
      </p>
      <Link href="/add" className="btn-primary mt-1">
        Add your first piece
      </Link>
    </div>
  );
}
