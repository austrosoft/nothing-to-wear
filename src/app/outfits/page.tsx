import Link from "next/link";
import OutfitCard from "@/components/OutfitCard";
import { PageHeader, Screen } from "@/components/PageHeader";
import { listOutfits } from "@/lib/outfits/repo";

export const dynamic = "force-dynamic";

const SOURCES = ["ai", "manual"] as const;
type Source = (typeof SOURCES)[number];

interface Props {
  searchParams: Promise<{ source?: string }>;
}

export default async function OutfitsPage({ searchParams }: Props) {
  const { source } = await searchParams;
  const active = SOURCES.includes(source as Source) ? (source as Source) : undefined;

  const all = await listOutfits();
  const counts = {
    ai: all.filter((o) => o.source === "ai").length,
    manual: all.filter((o) => o.source !== "ai").length,
  };
  const outfits = active
    ? all.filter((o) => (active === "ai" ? o.source === "ai" : o.source !== "ai"))
    : all;

  return (
    <>
      <PageHeader
        title="Outfits"
        subtitle={`${all.length} ${all.length === 1 ? "look" : "looks"}`}
        action={
          all.length > 0 ? (
            <Link href="/stylist" className="chip chip-on tap px-4">
              Style me
            </Link>
          ) : undefined
        }
      />

      <Screen>
        {all.length === 0 ? (
          <EmptyState />
        ) : (
          <>
            {/* Only worth a row when there is actually a mix to sift. */}
            {counts.ai > 0 && counts.manual > 0 && (
              <div className="scroll-row py-0.5">
                <Chip href="/outfits" on={!active} label="All" count={all.length} />
                <Chip
                  href="/outfits?source=ai"
                  on={active === "ai"}
                  label="AI-styled"
                  count={counts.ai}
                />
                <Chip
                  href="/outfits?source=manual"
                  on={active === "manual"}
                  label="Hand-made"
                  count={counts.manual}
                />
              </div>
            )}

            {/*
              One look per row on a phone, deliberately.

              A 2-up grid puts the board at ~191px, which makes the shoes zone
              about 60x48px — at that size every flat-lay is a smudge with a
              caption and you have to tap in to find out which look it is. Full
              width, every piece is recognisable, which is the only reason to
              have a gallery instead of a list of names. Wider screens, where
              a tile is still big enough to read, get two and three up.
            */}
            <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {outfits.map((outfit) => (
                <OutfitCard key={outfit.id} outfit={outfit} />
              ))}
            </div>
          </>
        )}
      </Screen>
    </>
  );
}

function Chip({
  href,
  on,
  label,
  count,
}: {
  href: string;
  on: boolean;
  label: string;
  count: number;
}) {
  return (
    <Link href={href} className={`chip ${on ? "chip-on" : ""}`} aria-current={on ? "true" : undefined}>
      {label}
      <span className={`ml-1.5 tabular-nums ${on ? "opacity-70" : "opacity-60"}`}>{count}</span>
    </Link>
  );
}

function EmptyState() {
  return (
    <div className="card flex flex-col items-center gap-3 px-6 py-12 text-center">
      <p className="text-[15px] font-medium">No outfits yet.</p>
      <p className="max-w-[17rem] text-[13px] leading-relaxed text-muted">
        Describe a vibe and let the stylist assemble a look from what you own, or drop pieces into
        slots yourself.
      </p>
      <div className="mt-1 flex w-full max-w-[17rem] flex-col gap-2">
        <Link href="/stylist" className="btn-block">
          Ask the stylist
        </Link>
        <Link href="/build" className="btn-ghost w-full">
          Mix &amp; match
        </Link>
      </div>
    </div>
  );
}
