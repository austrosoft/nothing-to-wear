import Link from "next/link";
import ItemCard from "@/components/ItemCard";
import { PageHeader, Screen } from "@/components/PageHeader";
import ClosetSwitch, { currentClosetName } from "@/components/ClosetSwitch";
import PendingWatcher from "@/components/PendingWatcher";
import { categoryCounts, closetProgress, listItems } from "@/lib/items/repo";
import { CATEGORIES, CATEGORY_LABELS, type Category } from "@/lib/taxonomy";

export const dynamic = "force-dynamic";

interface Props {
  searchParams: Promise<{ q?: string; category?: string; state?: string }>;
}

export default async function ClosetPage({ searchParams }: Props) {
  const { q, category, state } = await searchParams;
  /*
   * "reading" | "check" | "unseen" — a view of what the AI still owes, not a
   * category. `unseen` is the way back from "Dismiss all": labels she cleared
   * in bulk without reading, which are no longer outstanding but are also not
   * anything she has agreed with.
   */
  const stateFilter =
    state === "reading" || state === "check" || state === "unseen" ? state : undefined;
  const active = CATEGORIES.includes(category as Category) ? (category as Category) : undefined;

  const [all, counts, progress] = await Promise.all([
    listItems({ q, category: active }),
    categoryCounts(),
    closetProgress(),
  ]);

  /*
   * Filtered here rather than in SQL because these are views of the SAME list
   * she is already looking at, and the counts in the chips have to agree with
   * what a tap produces. A second query would let them drift.
   */
  const items =
    stateFilter === "reading"
      ? all.filter((i) => i.labelState === "pending")
      : stateFilter === "check"
        ? all.filter((i) => i.labelState === "failed" || (i.aiGenerated === 1 && !i.reviewedAt))
        : stateFilter === "unseen"
          ? all.filter((i) => i.reviewedVia === "dismissed")
          : all;

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  // Drives the self-refresh: a garment that says "Reading" has to stop saying it.
  const pending = progress.reading;
  const toCheck = progress.toReview + progress.failed;
  const closet = await currentClosetName();
  const present = CATEGORIES.filter((c) => counts[c]);

  return (
    <>
      <PageHeader
        title="Closet"
        // Names the closet you are in as well as the count. Without it, the
        // only way to tell a test closet from a real one is to recognise the
        // garments — which is exactly the confusion this feature exists to end.
        subtitle={
          pending > 0
            ? `${closet} · ${total} ${total === 1 ? "piece" : "pieces"} · reading ${pending}`
            : `${closet} · ${total} ${total === 1 ? "piece" : "pieces"}`
        }
        action={<ClosetSwitch next="/closet" />}
      />

      <Screen>
        <PendingWatcher pending={pending} />
        {/* A plain GET form: search survives a refresh and needs no JavaScript.
            No submit button — the phone keyboard's Search key does that job, and
            a button here would cost a third of the row. */}
        <form action="/closet" role="search" className="relative">
          {active && <input type="hidden" name="category" value={active} />}
          <svg
            viewBox="0 0 24 24"
            className="pointer-events-none absolute left-3 top-1/2 size-[18px] -translate-y-1/2 text-muted"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            aria-hidden
          >
            <circle cx="11" cy="11" r="6.5" />
            <path d="m16 16 4 4" />
          </svg>
          <input
            type="search"
            name="q"
            defaultValue={q ?? ""}
            enterKeyHint="search"
            autoCapitalize="none"
            autoCorrect="off"
            className="field pl-10"
            placeholder="blue blouse, linen, wool…"
            aria-label="Search your closet"
          />
        </form>

        {(present.length > 0 || pending > 0 || toCheck > 0) && (
          <div className="scroll-row mt-2.5 py-0.5">
            {/* The AI's own state leads the row: it is what changes minute to
                minute, and an action inside a .scroll-row goes first or walks
                off the right edge once there are enough categories. */}
            {pending > 0 && (
              <Chip
                href={href({ q, category: active, state: "reading" })}
                on={stateFilter === "reading"}
                label="Reading"
                count={pending}
              />
            )}
            {toCheck > 0 && (
              <Chip
                href={href({ q, category: active, state: "check" })}
                on={stateFilter === "check"}
                label="To check"
                count={toCheck}
              />
            )}
            {/*
              Only while it is the view you are in. She dismissed these to stop
              being asked about them, so a permanent chip with a count on the
              screen she uses most would be the same nag wearing a quieter
              face. It appears because Review sent her here, and it is here so
              that "All" is not left claiming to be selected while a filter is
              on.
            */}
            {stateFilter === "unseen" && (
              <Chip
                href={href({ q, category: active, state: "unseen" })}
                on
                label="Not read"
                count={items.length}
              />
            )}
            <Chip href={href({ q })} on={!active && !stateFilter} label="All" count={total} />
            {present.map((c) => (
              <Chip
                key={c}
                href={href({ q, category: c })}
                on={active === c && !stateFilter}
                label={CATEGORY_LABELS[c]}
                count={counts[c]}
              />
            ))}
          </div>
        )}

        {items.length === 0 ? (
          <Empty searching={Boolean(q)} filtered={Boolean(stateFilter)} />
        ) : (
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {items.map((item) => (
              <ItemCard key={item.id} item={item} />
            ))}
          </div>
        )}
      </Screen>
    </>
  );
}

function href(params: Record<string, string | undefined>) {
  const search = new URLSearchParams(
    Object.entries(params).filter((e): e is [string, string] => Boolean(e[1])),
  );
  const qs = search.toString();
  return qs ? `/closet?${qs}` : "/closet";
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

function Empty({ searching, filtered }: { searching: boolean; filtered?: boolean }) {
  // A filter that matches nothing is not an empty closet, and telling her it is
  // — under a chip row full of garments — reads as the app having lost them.
  if (filtered && !searching) {
    return (
      <div className="card mt-3 flex flex-col items-center gap-3 px-6 py-12 text-center">
        <p className="text-[15px] font-medium">Nothing here.</p>
        <p className="max-w-[16rem] text-[13px] leading-relaxed text-muted">
          Tap All to see the whole closet.
        </p>
      </div>
    );
  }

  return (
    <div className="card mt-3 flex flex-col items-center gap-3 px-6 py-12 text-center">
      <p className="text-[15px] font-medium">
        {searching ? "Nothing matched that." : "Your closet is empty."}
      </p>
      <p className="max-w-[16rem] text-[13px] leading-relaxed text-muted">
        {searching
          ? "Try a colour, a fabric, or part of the name."
          : "Photograph a few pieces and Clother will label them for you."}
      </p>
      {!searching && (
        <Link href="/add" className="btn-primary mt-1">
          Add your first piece
        </Link>
      )}
    </div>
  );
}
