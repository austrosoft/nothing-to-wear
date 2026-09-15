import Link from "next/link";
import StylistWorkbench from "@/components/StylistWorkbench";
import { isAIConfigured } from "@/lib/ai/client";
import { listItems } from "@/lib/items/repo";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Stylist · Clother",
  description: "Describe a vibe and get outfits from the clothes you already own.",
};

export default async function StylistPage() {
  // One row is all we need: the question is "is there anything wearable here",
  // not "how many things are there".
  const [anyOwned] = await listItems({ status: "owned", limit: 1 });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Stylist</h1>
        <p className="text-sm text-muted">Dressed from what you already own.</p>
        <Link href="/closet" className="ml-auto text-sm text-muted hover:text-ink">
          Back to closet
        </Link>
      </div>

      {anyOwned ? (
        <StylistWorkbench aiConfigured={isAIConfigured()} />
      ) : (
        <EmptyCloset />
      )}
    </div>
  );
}

function EmptyCloset() {
  return (
    <div className="card flex flex-col items-center gap-3 px-6 py-16 text-center">
      <p className="text-lg font-medium">Nothing to dress you in yet.</p>
      <p className="max-w-sm text-sm text-muted">
        The stylist only ever suggests clothes you actually own, so it needs a closet to work
        from. Photograph a handful of pieces — a few tops, a few bottoms, a pair of shoes — and
        come back.
      </p>
      <Link href="/add" className="btn-primary mt-1">
        Add your first piece
      </Link>
    </div>
  );
}
