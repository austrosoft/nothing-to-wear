import Link from "next/link";
import StylistWorkbench from "@/components/StylistWorkbench";
import { PageHeader, Screen } from "@/components/PageHeader";
import { isAIConfigured } from "@/lib/ai/client";
import { listItems } from "@/lib/items/repo";
import { stylistChoice, type StylistChoice } from "@/lib/stylist-version";
import VersionSwitch from "@/components/stylist-alpha/VersionSwitch";
import AlphaHost from "@/components/stylist-alpha/AlphaHost";
import { estimateSeconds } from "@/lib/ai/stylist-alpha";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Stylist · Nothing to Wear",
  description: "Describe a vibe and get outfits from the clothes you already own.",
};

export default async function StylistPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // alpha-06: B is the default (the review's pick). A stays reachable on dev
  // servers only, via ?board=a, until Dominik confirms B — then the flag and
  // A's code path go. Production always gets B: never a toggle anybody ships.
  const board = process.env.NODE_ENV !== "production" && (await searchParams).board === "a" ? "a" : "b";
  // Owned only, deliberately: the stylist dresses you from what is in the
  // wardrobe, not from what you archived or put on a wishlist.
  const owned = await listItems({ status: "owned", labelledOnly: true });

  /*
   * THE ALPHA SWITCH (alpha-01). Without the owner's grant this is
   * `{ access: false, version: "classic" }` and the page below renders the
   * tree it always has: no switch in the header, the same workbench. And if
   * reading the choice fails for any reason, the answer is classic — the
   * alpha must never be the reason this page does not load.
   */
  const wearCounts = {
    any: owned.length,
    // The same rule the stylist applies: Anytime counts for both.
    work: owned.filter((i) => (i.wearType ?? "anytime") !== "non_work").length,
    non_work: owned.filter((i) => (i.wearType ?? "anytime") !== "work").length,
    // Only work and non_work are ever hers alone (Anytime is also the default),
    // so these are the garments she has actually tagged.
    tagged: {
      work: owned.filter((i) => i.wearType === "work").length,
      non_work: owned.filter((i) => i.wearType === "non_work").length,
    },
  };

  const choice: StylistChoice = await stylistChoice().catch(() => ({
    access: false,
    version: "classic" as const,
  }));

  return (
    <>
      <PageHeader
        title="Stylist"
        subtitle="Dressed from what you own"
        action={choice.access ? <VersionSwitch version={choice.version} /> : undefined}
      />
      <Screen>
        {owned.length > 0 ? (
          choice.version === "alpha" ? (
            <AlphaHost
              aiConfigured={isAIConfigured()}
              closetSize={owned.length}
              wearCounts={wearCounts}
              boot={{
                spreadSeconds: estimateSeconds("spread"),
                roundSeconds: estimateSeconds("round"),
                wearCounts,
                board,
              }}
            />
          ) : (
            <StylistWorkbench
              aiConfigured={isAIConfigured()}
              closetSize={owned.length}
              wearCounts={wearCounts}
            />
          )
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
