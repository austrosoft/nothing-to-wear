import Link from "next/link";
import StylistWorkbench from "@/components/StylistWorkbench";
import { PageHeader, Screen } from "@/components/PageHeader";
import { isAIConfigured } from "@/lib/ai/client";
import { listItems } from "@/lib/items/repo";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Stylist · Nothing to Wear",
  description: "Describe a vibe and get outfits from the clothes you already own.",
};

export default async function StylistPage() {
  // Owned only, deliberately: the stylist dresses you from what is in the
  // wardrobe, not from what you archived or put on a wishlist.
  const owned = await listItems({ status: "owned", labelledOnly: true });

  return (
    <>
      <PageHeader title="Stylist" subtitle="Dressed from what you own" />
      <Screen>
        {owned.length > 0 ? (
          <StylistWorkbench
            aiConfigured={isAIConfigured()}
            closetSize={owned.length}
            wearCounts={{
              any: owned.length,
              // The same rule the stylist applies: Anytime counts for both.
              work: owned.filter((i) => i.wearType === "work" || i.wearType === "anytime").length,
              non_work: owned.filter((i) => i.wearType === "non_work" || i.wearType === "anytime").length,
            }}
          />
        ) : (
          <EmptyCloset />
        )}
      </Screen>
    </>
  );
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
