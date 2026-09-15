import Link from "next/link";
import ItemCard from "@/components/ItemCard";
import { categoryCounts, listItems } from "@/lib/items/repo";
import { CATEGORIES, CATEGORY_LABELS, type Category } from "@/lib/taxonomy";

export const dynamic = "force-dynamic";

interface Props {
  searchParams: Promise<{ q?: string; category?: string }>;
}

export default async function ClosetPage({ searchParams }: Props) {
  const { q, category } = await searchParams;
  const active = CATEGORIES.includes(category as Category) ? (category as Category) : undefined;

  const [items, counts] = await Promise.all([
    listItems({ q, category: active }),
    categoryCounts(),
  ]);

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const present = CATEGORIES.filter((c) => counts[c]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Closet</h1>
        <p className="text-sm text-muted">
          {total} {total === 1 ? "piece" : "pieces"}
        </p>
        <Link href="/add" className="btn-primary ml-auto">
          Add pieces
        </Link>
      </div>

      {/* A plain GET form — search survives a refresh and needs no JavaScript. */}
      <form className="flex gap-2" action="/closet">
        {active && <input type="hidden" name="category" value={active} />}
        <input
          name="q"
          defaultValue={q ?? ""}
          className="field"
          placeholder="Search — blue blouse, linen, wool coat…"
          aria-label="Search your closet"
        />
        <button className="btn-ghost" type="submit">
          Search
        </button>
      </form>

      {present.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <Chip href={buildHref({ q })} active={!active} label={`All ${total}`} />
          {present.map((c) => (
            <Chip
              key={c}
              href={buildHref({ q, category: c })}
              active={active === c}
              label={`${CATEGORY_LABELS[c]} ${counts[c]}`}
            />
          ))}
        </div>
      )}

      {items.length === 0 ? (
        <EmptyState searching={Boolean(q)} />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {items.map((item) => (
            <ItemCard key={item.id} item={item} />
          ))}
        </div>
      )}
    </div>
  );
}

function buildHref(params: Record<string, string | undefined>) {
  const search = new URLSearchParams(
    Object.entries(params).filter((e): e is [string, string] => Boolean(e[1])),
  );
  const qs = search.toString();
  return qs ? `/closet?${qs}` : "/closet";
}

function Chip({ href, active, label }: { href: string; active: boolean; label: string }) {
  return (
    <Link
      href={href}
      className={`rounded-full border px-3 py-1 text-sm transition-colors ${
        active
          ? "border-accent bg-accent text-accent-ink"
          : "border-edge bg-surface text-muted hover:bg-sunk"
      }`}
    >
      {label}
    </Link>
  );
}

function EmptyState({ searching }: { searching: boolean }) {
  return (
    <div className="card flex flex-col items-center gap-3 px-6 py-16 text-center">
      <p className="text-lg font-medium">
        {searching ? "Nothing matched that." : "Your closet is empty."}
      </p>
      <p className="max-w-sm text-sm text-muted">
        {searching
          ? "Try a colour, a fabric, or part of the name."
          : "Photograph a few pieces and Clother will label them for you. Open this page on your phone with npm run dev:lan and shoot straight into it."}
      </p>
      {!searching && (
        <Link href="/add" className="btn-primary mt-1">
          Add your first piece
        </Link>
      )}
    </div>
  );
}
