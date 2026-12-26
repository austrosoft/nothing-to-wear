import Link from "next/link";
import ItemCard from "@/components/ItemCard";
import ClosetScroll from "@/components/ClosetScroll";
import { ClosetActiveFilters, ClosetFilter } from "@/components/ItemFilterPanel";
import { filterCount, filterFromQuery, filterToQuery, passesFilter } from "@/lib/items/filter";
import { searchItems } from "@/lib/items/search";
import { closetQuery } from "@/lib/closet-return";
import { PageHeader, Screen } from "@/components/PageHeader";
import { currentClosetName } from "@/components/ClosetSwitch";
import PendingWatcher from "@/components/PendingWatcher";
import SelectGrid, { SelectedCount, SelectProvider } from "@/components/SelectGrid";
import { categoryCounts, closetProgress, listItems } from "@/lib/items/repo";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  type Category,
} from "@/lib/taxonomy";

export const dynamic = "force-dynamic";

interface Props {
  searchParams: Promise<{
    q?: string;
    category?: string;
    state?: string;
    colour?: string;
    season?: string;
    for?: string;
    select?: string;
    reset?: string;
  }>;
}

export default async function ClosetPage({ searchParams }: Props) {
  const { q, category, state, select, reset, ...filterParams } = await searchParams;
  const filter = filterFromQuery(filterParams);
  const selecting = select === "1";
  /*
   * The one state view left, and it is not a duplicate of anything: labels she
   * cleared with "Dismiss all" and has never read. Reached from /review, which
   * is the only place that knows they exist.
   *
   * "Reading" and "To check" used to be chips here too, and they were the third
   * telling of a fact the bar and the card badges already carry. Dominik:
   * "Technically there can only be two. One, the top bar... And the per-card
   * ones, if you want to check one by one. So there should only be two." They
   * are gone rather than hidden — a filter nothing links to is dead code that
   * still has to be kept working.
   */
  const stateFilter = state === "unseen" ? state : undefined;
  const active = CATEGORIES.includes(category as Category) ? (category as Category) : undefined;
  const filterQuery = filterToQuery(filter);
  const from = closetQuery({ q, category: active, ...filterQuery, state: stateFilter });

  const [closetItems, counts, progress] = await Promise.all([
    listItems({ limit: 2000 }),
    categoryCounts(),
    closetProgress(),
  ]);

  /*
   * Filtered here rather than in SQL because these are views of the SAME list
   * she is already looking at, and the counts in the chips have to agree with
   * what a tap produces. A second query would let them drift.
   */
  const all = closetItems.filter((i) => !active || i.category === active);
  const viewed = stateFilter === "unseen" ? all.filter((i) => i.reviewedVia === "dismissed") : all;
  const { items: matched, close } = searchItems(viewed, q ?? "");
  const items = matched.filter((i) => passesFilter(i, filter));
  // Nothing here for that search, but something in another category: say where.
  const elsewhere =
    q && active && !matched.length ? searchItems(closetItems, q).items.filter((i) => passesFilter(i, filter)).length : 0;

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  // Drives the self-refresh: a garment that says "Reading" has to stop saying it.
  const pending = progress.reading;
  const closet = await currentClosetName();
  const present = CATEGORIES.filter((c) => counts[c]);

  return (
    <Selecting on={selecting}>
      {selecting ? (
        <PageHeader
          title="Select pieces"
          subtitle={<SelectedCount />}
          action={
            <Link
              href={href({ q, category: active, ...filterQuery })}
              className="tap flex items-center px-1 text-[15px] font-semibold text-accent active:opacity-60"
              data-testid="select-toggle"
            >
              Done
            </Link>
          }
        />
      ) : (
        <PageHeader
          title="Closet"
          // Names the closet you are in as well as the count, and is the way to
          // your account: that link used to be the header action, which is
          // where Select belongs (the iOS Photos convention).
          subtitle={
            pending > 0
              ? `${closet} · ${total} ${total === 1 ? "piece" : "pieces"} · reading ${pending}`
              : `${closet} · ${total} ${total === 1 ? "piece" : "pieces"}`
          }
          subtitleHref="/account"
          action={
            <Link
              href={href({ q, category: active, ...filterQuery, select: "1" })}
              className="tap flex items-center px-1 text-[15px] font-medium text-accent active:opacity-60"
              data-testid="select-toggle"
            >
              Select
            </Link>
          }
        />
      )}

      <Screen>
        <PendingWatcher pending={pending} />
        {/* Where a reset link lands (reset-01): one line saying it worked. */}
        {reset === "1" && (
          <p className="mb-3 text-[13px] text-accent" data-testid="reset-done" role="status">
            ✓ Password changed. You&apos;re signed in.
          </p>
        )}
        {/* A plain GET form: search survives a refresh and needs no JavaScript.
            No submit button — the phone keyboard's Search key does that job, and
            a button here would cost a third of the row. */}
        <div className="flex gap-2">
        <form action="/closet" role="search" className="relative min-w-0 flex-1">
          {active && <input type="hidden" name="category" value={active} />}
          {Object.entries(filterQuery).map(
            ([name, value]) => value && <input key={name} type="hidden" name={name} value={value} />,
          )}
          {selecting && <input type="hidden" name="select" value="1" />}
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
        <ClosetFilter
          filter={filter}
          params={{ q, category: active, state: stateFilter, select: selecting ? "1" : undefined }}
          pieces={matched.map((i) => ({
            colors: i.colors.map(({ name }) => ({ name })),
            seasons: i.seasons,
            wearType: i.wearType,
          }))}
        />
        </div>

        {(present.length > 0 || stateFilter) && (
          <div className="scroll-row mt-2.5 py-0.5">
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
            <Chip
              href={href({ q, ...filterQuery, select: selecting ? "1" : undefined })}
              on={!active && !stateFilter}
              label="All"
              count={total}
            />
            {present.map((c) => (
              <Chip
                key={c}
                href={href({ q, category: c, ...filterQuery, select: selecting ? "1" : undefined })}
                on={active === c && !stateFilter}
                label={CATEGORY_LABELS[c]}
                count={counts[c]}
              />
            ))}
          </div>
        )}

        {filterCount(filter) > 0 && (
          <div className="mt-2">
            <ClosetActiveFilters
              filter={filter}
              params={{ q, category: active, state: stateFilter, select: selecting ? "1" : undefined }}
            />
          </div>
        )}

        {close && items.length > 0 && (
          <p className="mt-3 text-[13px] text-muted" data-testid="closet-close">
            Nothing spelled “{q}”. Closest:
          </p>
        )}

        {items.length === 0 ? (
          <Empty
            q={q}
            filtered={Boolean(stateFilter || filterCount(filter))}
            category={active}
            elsewhere={elsewhere}
            everywhereHref={href({ q, ...filterQuery, select: selecting ? "1" : undefined })}
          />
        ) : selecting ? (
          <SelectGrid items={items} />
        ) : (
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {items.map((item) => (
              <ItemCard key={item.id} item={item} from={from} />
            ))}
          </div>
        )}
        <ClosetScroll />
      </Screen>
    </Selecting>
  );
}

/** Select mode shares its picked set with the header's "3 selected". */
function Selecting({ on, children }: { on: boolean; children: React.ReactNode }) {
  return on ? <SelectProvider>{children}</SelectProvider> : <>{children}</>;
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

function Empty({
  q,
  filtered,
  category,
  elsewhere,
  everywhereHref,
}: {
  q?: string;
  filtered: boolean;
  category?: Category;
  /** How many the same search finds outside this category. */
  elsewhere: number;
  everywhereHref: string;
}) {
  const box = "card mt-3 flex flex-col items-center gap-3 px-6 py-12 text-center";
  const where = category ? CATEGORY_LABELS[category] : "your closet";
  if (q) {
    return (
      <div className={box}>
        <p className="text-[15px] font-medium">
          Nothing in {where} matches “{q}”{filtered ? " with this filter" : ""}.
        </p>
        {elsewhere > 0 ? (
          <Link href={everywhereHref} className="btn-primary mt-1">
            Show {elsewhere} in the whole closet
          </Link>
        ) : (
          <p className="max-w-[16rem] text-[13px] leading-relaxed text-muted">
            Try a colour, a fabric, or part of the name.
          </p>
        )}
      </div>
    );
  }
  // A filter that matches nothing is not an empty closet, and telling her it is
  // — under a chip row full of garments — reads as the app having lost them.
  if (filtered) {
    return (
      <div className={box}>
        <p className="text-[15px] font-medium">Nothing here fits.</p>
        <Link href="/closet" className="btn-primary mt-1">
          Show the whole closet
        </Link>
      </div>
    );
  }
  return (
    <div className={box}>
      <p className="text-[15px] font-medium">Your closet is empty.</p>
      <p className="max-w-[16rem] text-[13px] leading-relaxed text-muted">
        Photograph a few pieces and they will be labelled for you.
      </p>
      <Link href="/add" className="btn-primary mt-1">
        Add your first piece
      </Link>
    </div>
  );
}
