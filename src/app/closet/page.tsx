import Link from "next/link";
import ItemCard from "@/components/ItemCard";
import { PageHeader, Screen } from "@/components/PageHeader";
import ClosetSwitch, { currentClosetName } from "@/components/ClosetSwitch";
import PendingWatcher from "@/components/PendingWatcher";
import { categoryCounts, listItems } from "@/lib/items/repo";
import { CATEGORIES, CATEGORY_LABELS, type Category } from "@/lib/taxonomy";

export const dynamic = "force-dynamic";

interface Props {
  searchParams: Promise<{ q?: string; category?: string }>;
}

export default async function ClosetPage({ searchParams }: Props) {
  const { q, category } = await searchParams;
  const active = CATEGORIES.includes(category as Category) ? (category as Category) : undefined;

  const [items, counts] = await Promise.all([listItems({ q, category: active }), categoryCounts()]);

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  // Drives the self-refresh: a garment that says "Reading" has to stop saying it.
  const pending = items.filter((i) => i.labelState === "pending").length;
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

        {present.length > 0 && (
          <div className="scroll-row mt-2.5 py-0.5">
            <Chip href={href({ q })} on={!active} label="All" count={total} />
            {present.map((c) => (
              <Chip
                key={c}
                href={href({ q, category: c })}
                on={active === c}
                label={CATEGORY_LABELS[c]}
                count={counts[c]}
              />
            ))}
          </div>
        )}

        {items.length === 0 ? (
          <Empty searching={Boolean(q)} />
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

function Empty({ searching }: { searching: boolean }) {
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
