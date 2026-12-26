import Link from "next/link";
import { redirect } from "next/navigation";
import BetaSwitch from "@/components/outfits-beta/BetaSwitch";
import { outfitsBetaEnabled } from "@/lib/accounts";
import { PageHeader, Screen } from "@/components/PageHeader";
import OutfitsBeta from "@/components/outfits-beta/OutfitsBeta";
import NewSuitcase from "@/components/outfits-beta/NewSuitcase";
import { SuitcaseCover } from "@/components/outfits-beta/LookCard";
import { loadBeta } from "@/lib/outfits/suitcases";
import { countArchivedOutfits, getOutfit } from "@/lib/outfits/repo";
import { ArchiveUndo } from "@/components/OutfitArchive";
import { FOR_FILTERS, WORN_FILTERS, type BetaFilters, type ForFilter, type WornFilter } from "@/lib/outfits/beta";
import { CATEGORIES, type Category } from "@/lib/taxonomy";

export const dynamic = "force-dynamic";

type Search = Record<string, string | string[] | undefined>;

const list = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

/** The URL's filters, validated — anything unrecognised is dropped, not trusted. */
function filtersFrom(sp: Search): BetaFilters {
  const worn = String(sp.worn ?? "any");
  const forValue = String(sp.for ?? "any");
  return {
    brands: list(sp.brand).map((b) => b.slice(0, 80)).slice(0, 30),
    categories: list(sp.has).filter((c): c is Category => (CATEGORIES as readonly string[]).includes(c)),
    worn: (WORN_FILTERS as readonly string[]).includes(worn) ? (worn as WornFilter) : "any",
    for: (FOR_FILTERS as readonly string[]).includes(forValue) ? (forValue as ForFilter) : "any",
    warmth: list(sp.warmth)
      .map(Number)
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 5),
  };
}

/**
 * The outfits BETA, beside the classic /outfits and not in place of it.
 *
 * Two tabs: the looks (search, one filter sheet, compact flat-lay cards) and
 * the suitcases — virtual groupings like "Japan trip", where one look can sit
 * in several. Archived looks are out of both, as they are out of /outfits.
 */
export default async function OutfitsBetaPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  // Switched off: the classic page is Outfits again.
  if (!(await outfitsBetaEnabled())) redirect("/outfits");
  const tab = sp.tab === "suitcases" ? "suitcases" : "outfits";
  const { looks, suitcases } = await loadBeta();
  const suitcaseNames = Object.fromEntries(suitcases.map((s) => [s.id, s.name]));

  // The way into Put away, as on the classic page: only while it holds
  // something. Without it a look put away from the beta had no way back.
  const putAway = await countArchivedOutfits();
  // Right after Put away: the Undo line, for a look of HERS that really is put
  // away. A stale or foreign id in the URL renders nothing.
  const justPutAway = typeof sp.archived === "string" ? await getOutfit(sp.archived) : null;
  const undo = justPutAway?.archivedAt ? justPutAway : null;
  const subtitle = `${looks.length} ${looks.length === 1 ? "look" : "looks"} · ${suitcases.length} ${
    suitcases.length === 1 ? "suitcase" : "suitcases"
  }${putAway > 0 ? ` · ${putAway} put away` : ""}`;

  return (
    <>
      <PageHeader
        title="Outfits"
        subtitle={subtitle}
        subtitleHref={putAway > 0 ? "/outfits/archive" : undefined}
        // The switch is the way back to the classic page. On the Suitcases
        // tab the header says "New suitcase" instead; the switch is one tab
        // away, and making a suitcase is the thing that tab is for.
        action={tab === "suitcases" ? <NewSuitcase kind="header" /> : <BetaSwitch on />}
      />

      <Screen>
        {undo && <ArchiveUndo key={undo.id} id={undo.id} name={undo.name} />}
        <Tabs tab={tab} looks={looks.length} suitcases={suitcases.length} />

        <div className="mt-3">
          {tab === "outfits" ? (
            <OutfitsBeta
              looks={looks}
              suitcaseNames={suitcaseNames}
              initialQuery={String(sp.q ?? "").slice(0, 100)}
              initialExact={sp.exact === "1"}
              initialFilters={filtersFrom(sp)}
            />
          ) : suitcases.length === 0 ? (
            <div className="card flex flex-col items-center gap-3 px-6 py-12 text-center" data-testid="suitcases-empty">
              <SuitcaseGlyph />
              <p className="text-[15px] font-medium">Group looks for a trip or a season.</p>
              <div className="mt-1 w-full max-w-[17rem]">
                <NewSuitcase kind="empty" />
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3" data-testid="suitcase-grid">
                {/* First, so making one is the most obvious thing here. */}
                <NewSuitcase kind="card" />
                {suitcases.map((s) => (
                  <Link
                    key={s.id}
                    href={`/outfits/suitcases/${s.id}`}
                    className="card block p-2 active:opacity-70"
                    data-testid="suitcase-card"
                  >
                    <SuitcaseCover images={s.cover} />
                    <p className="mt-2 truncate px-1 text-[15px] font-medium leading-tight">{s.name}</p>
                    <p className="mt-0.5 px-1 pb-1 text-[12px] text-muted">
                      {s.lookCount === 0 ? "Empty" : `${s.lookCount} ${s.lookCount === 1 ? "look" : "looks"}`}
                    </p>
                  </Link>
                ))}
              </div>
              <p className="mx-auto mt-4 max-w-[20rem] text-center text-[13px] leading-relaxed text-muted">
                A suitcase is a set of looks — a trip, a season, a week of work. A look can be in several.
              </p>
            </>
          )}
        </div>
      </Screen>
    </>
  );
}

/**
 * Outfits | Suitcases. Links, not state: each tab is its own URL, so the
 * header can carry the right action for it and Back lands on the right one.
 * Drawn as the app's segmented track (SegmentedChoice's look).
 */
function Tabs({ tab, looks, suitcases }: { tab: "outfits" | "suitcases"; looks: number; suitcases: number }) {
  const item = (on: boolean) =>
    `flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl text-[14px] font-medium transition-colors ${
      on
        ? "bg-raised font-semibold text-ink shadow-[0_1px_3px_rgba(0,0,0,0.12),0_1px_1px_rgba(0,0,0,0.06)]"
        : "text-muted active:bg-surface"
    }`;
  return (
    <nav className="flex gap-1 rounded-2xl bg-sunk p-1" aria-label="Outfits or suitcases" data-testid="beta-tabs">
      <Link href="/outfits/beta" replace className={item(tab === "outfits")} aria-current={tab === "outfits" ? "page" : undefined}>
        Outfits <span className="font-normal tabular-nums opacity-60">{looks}</span>
      </Link>
      <Link
        href="/outfits/beta?tab=suitcases"
        replace
        className={item(tab === "suitcases")}
        aria-current={tab === "suitcases" ? "page" : undefined}
        data-testid="tab-suitcases"
      >
        Suitcases <span className="font-normal tabular-nums opacity-60">{suitcases}</span>
      </Link>
    </nav>
  );
}

function SuitcaseGlyph() {
  return (
    <div className="flex size-14 items-center justify-center rounded-2xl bg-sunk text-muted">
      <svg viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <rect x="3.5" y="7.5" width="17" height="12" rx="2.5" />
        <path d="M9 7.5V5.5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5.5v2" />
      </svg>
    </div>
  );
}
