import Link from "next/link";
import { redirect } from "next/navigation";
import OutfitCard from "@/components/OutfitCard";
import { PageHeader, Screen } from "@/components/PageHeader";
import { countArchivedOutfits, getOutfit, listOutfits } from "@/lib/outfits/repo";
import { ArchiveUndo } from "@/components/OutfitArchive";
import BetaSwitch from "@/components/outfits-beta/BetaSwitch";
import { outfitsBetaEnabled } from "@/lib/accounts";
import { isAiSource } from "@/lib/outfits/source";

export const dynamic = "force-dynamic";

const SOURCES = ["ai", "manual"] as const;
type Source = (typeof SOURCES)[number];

interface Props {
  /** `archived=<id>` is set by the Archive action, for the Undo line. */
  searchParams: Promise<{ source?: string; archived?: string }>;
}

export default async function OutfitsPage({ searchParams }: Props) {
  const { source, archived: justArchived } = await searchParams;
  // The beta switch is on: Outfits IS the beta for this account.
  if (await outfitsBetaEnabled()) {
    redirect(justArchived ? `/outfits/beta?archived=${encodeURIComponent(justArchived)}` : "/outfits/beta");
  }
  const active = SOURCES.includes(source as Source) ? (source as Source) : undefined;

  // Archived looks are not in this list (listOutfits defaults to active).
  const [all, archivedCount, undoable] = await Promise.all([
    listOutfits(),
    countArchivedOutfits(),
    // Only a look of HERS that is actually archived gets an Undo line — a
    // stale or foreign id in the URL renders nothing.
    justArchived ? getOutfit(justArchived) : Promise.resolve(null),
  ]);
  const undo = undoable?.archivedAt ? undoable : null;
  const counts = {
    // AI created and AI inspired are both the stylist's work (outfit-edit-01).
    ai: all.filter((o) => isAiSource(o.source)).length,
    manual: all.filter((o) => !isAiSource(o.source)).length,
  };
  const outfits = active
    ? all.filter((o) => (active === "ai" ? isAiSource(o.source) : !isAiSource(o.source)))
    : all;

  return (
    <>
      <PageHeader
        title="Outfits"
        /*
          THE WAY INTO THE ARCHIVE, and it is only there while the archive has
          something in it. An empty archive link would be a control that leads
          nowhere; nothing is lost by its absence, because the only way a look
          gets in is the Archive action, and from that moment the count is
          here. The same subtitle-as-link the closet uses for /account, so
          the header keeps its one action (the beta switch).
        */
        subtitle={
          archivedCount > 0
            ? `${all.length} ${all.length === 1 ? "look" : "looks"} · ${archivedCount} put away`
            : `${all.length} ${all.length === 1 ? "look" : "looks"}`
        }
        subtitleHref={archivedCount > 0 ? "/outfits/archive" : undefined}
        // The header's one action is the beta switch. "Style me" was here and
        // went: the Stylist tab is one tap away and does exactly that.
        action={<BetaSwitch on={false} />}
      />

      <Screen>
        {undo && <ArchiveUndo key={undo.id} id={undo.id} name={undo.name} />}

        {all.length === 0 ? (
          archivedCount > 0 ? (
            <AllArchived count={archivedCount} />
          ) : (
            <EmptyState />
          )
        ) : (
          <>
            {/* Only worth a row when there is actually a mix to sift. */}
            {counts.ai > 0 && counts.manual > 0 && (
              <div className="scroll-row py-0.5">
                <Chip href="/outfits" on={!active} label="All" count={all.length} />
                <Chip
                  href="/outfits?source=ai"
                  on={active === "ai"}
                  label="By AI"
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

            {/* The second way in, for whoever scrolls to the end of the list
                looking for what is not in it. Same rule: only when non-empty. */}
            {archivedCount > 0 && (
              <Link
                href="/outfits/archive"
                className="card mt-4 flex min-h-11 items-center justify-between px-3.5 py-3 text-[14px] font-medium active:opacity-70"
                data-testid="archive-entry"
              >
                <span>Put away</span>
                <span className="flex items-center gap-1 text-muted">
                  {archivedCount}
                  <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="m9 5 7 7-7 7" />
                  </svg>
                </span>
              </Link>
            )}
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

/** Every look is archived: say so, rather than "No outfits yet". */
function AllArchived({ count }: { count: number }) {
  return (
    <div className="card flex flex-col items-center gap-3 px-6 py-12 text-center">
      <p className="text-[15px] font-medium">Nothing in your outfits.</p>
      <p className="max-w-[17rem] text-[13px] leading-relaxed text-muted">
        {count === 1 ? "One look is" : `${count} looks are`} put away, ready to bring back.
      </p>
      <Link href="/outfits/archive" className="btn-ghost w-full max-w-[17rem]" data-testid="archive-entry">
        See what&apos;s put away
      </Link>
    </div>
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
