import Link from "next/link";
import OutfitCard from "@/components/OutfitCard";
import { listOutfits } from "@/lib/outfits/repo";

export const dynamic = "force-dynamic";

export default async function OutfitsPage() {
  const outfits = await listOutfits();

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Outfits</h1>
        <p className="text-sm text-muted">
          {outfits.length} {outfits.length === 1 ? "look" : "looks"}
        </p>
        {outfits.length > 0 && (
          <div className="ml-auto flex gap-2">
            <Link href="/build" className="btn-ghost">
              Mix &amp; match
            </Link>
            <Link href="/stylist" className="btn-primary">
              Ask the stylist
            </Link>
          </div>
        )}
      </div>

      {outfits.length === 0 ? (
        <EmptyState />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {outfits.map((outfit) => (
            <OutfitCard key={outfit.id} outfit={outfit} />
          ))}
        </div>
      )}
    </div>
  );
}

function EmptyState() {
  return (
    <div className="card flex flex-col items-center gap-3 px-6 py-16 text-center">
      <p className="text-lg font-medium">No outfits yet.</p>
      <p className="max-w-sm text-sm text-muted">
        Describe a vibe and let the stylist assemble a look from what you own, or drop pieces into
        slots yourself.
      </p>
      <div className="mt-1 flex flex-wrap justify-center gap-2">
        <Link href="/stylist" className="btn-primary">
          Ask the stylist
        </Link>
        <Link href="/build" className="btn-ghost">
          Mix &amp; match
        </Link>
      </div>
    </div>
  );
}
