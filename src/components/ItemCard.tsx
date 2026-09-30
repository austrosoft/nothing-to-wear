import Link from "next/link";
import { imageUrl } from "@/lib/images/url";
import { CATEGORY_LABELS, DEFAULT_WEAR_TYPE, WEAR_TYPE_LABELS, type Category, type WearType } from "@/lib/taxonomy";
import type { Item } from "@/lib/items/repo";

/**
 * Two of these fit across a 430px screen. The text block is two tight lines —
 * every extra line costs a whole row of the grid.
 */
export default function ItemCard({
  item,
  select,
  from,
}: {
  item: Item;
  /** The closet's query (search, filters), so the garment's back chevron returns to it. */
  from?: string;
  /**
   * The closet's Select mode. The card becomes a toggle rather than a link —
   * a tap that opened the garment while she was picking forty of them would
   * throw the selection away. Only usable from a client component.
   */
  select?: { on: boolean; onToggle: () => void };
}) {
  const imageId = item.primaryImageId ?? item.imageIds[0];
  const body = <CardBody item={item} imageId={imageId} selected={select?.on} />;

  if (select) {
    return (
      <button
        type="button"
        aria-pressed={select.on}
        data-item-id={item.id}
        onClick={select.onToggle}
        className={`card block w-full overflow-hidden text-left active:opacity-70 ${
          select.on ? "ring-2 ring-accent" : ""
        }`}
      >
        {body}
      </button>
    );
  }

  return (
    <Link
      href={from ? `/closet/${item.id}?from=${encodeURIComponent(from)}` : `/closet/${item.id}`}
      className="card block overflow-hidden active:opacity-70"
    >
      {body}
    </Link>
  );
}

function CardBody({
  item,
  imageId,
  selected,
}: {
  item: Item;
  imageId: string | undefined;
  selected?: boolean;
}) {
  return (
    <>
      <div className="relative aspect-square bg-sunk">
        {imageId ? (
          // Plain <img>: renditions are already sized and encoded by sharp, and
          // the Next optimizer refuses local IPs — which is how the phone connects.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl(imageId, "card")}
            alt=""
            loading="lazy"
            className="size-full object-contain p-1.5"
          />
        ) : (
          <div className="flex size-full items-center justify-center text-[12px] text-muted">
            No photo
          </div>
        )}
        {/*
         * Three states, one badge slot, in priority order. A garment being read
         * is the most interesting thing the card can say — it is the reason she
         * can walk away from the wardrobe instead of watching a spinner — so it
         * outranks "check this label", which outranks nothing at all.
         *
         * The badge is also the ONLY thing that says WHICH garment. Dominik:
         * "You kind of need the per-card badges, because then I don't know
         * which ones haven't been processed and which ones have. The top bar
         * is just meant to tell you how many." Those two are the whole set;
         * the closet's state chips were a third copy and are gone.
         *
         * THREE STATES, THREE MEANINGS, AND NEITHER RED NOR GREEN. Red said
         * something was broken about a garment that is merely waiting for a
         * name, and green said the opposite of true — "green sounds like
         * something is done". Dark = the app is working on it. Neutral = have
         * a look when you like. Amber = this one wants something from you.
         */}
        {item.labelState === "pending" ? (
          <span className="absolute left-1.5 top-1.5 flex items-center gap-1 rounded-full bg-ink/80 px-2 py-0.5 text-[11px] font-semibold text-canvas backdrop-blur-sm">
            <span
              className="size-1.5 animate-pulse rounded-full bg-canvas"
              aria-hidden
            />
            Reading
          </span>
        ) : item.labelState === "failed" ? (
          /* "Needs a name", not "Needs you": the old wording was the same
             sentence the neutral badge was already saying, in a louder colour.
             This one names the thing that is actually missing. */
          <span className="absolute left-1.5 top-1.5 rounded-full bg-attention px-2 py-0.5 text-[11px] font-semibold text-attention-ink">
            Needs a name
          </span>
        ) : item.aiGenerated === 1 && item.reviewedAt === null ? (
          /*
             `reviewedAt`, not `aiGenerated` alone. Without it the badge never
             cleared: `ai_generated` is a permanent fact about who wrote the
             label, so every AI-named garment said "Check" for ever — including
             ones she had opened, confirmed or edited. The progress bar counts
             `toReview` as done + ai_generated + reviewedAt IS NULL, so the bar
             read "nothing to check" while every card still asked. Two numbers
             for one fact, disagreeing.

             This is the same condition the item screen uses to decide whether
             opening the garment counts as acknowledgement. */
          <span className="absolute left-1.5 top-1.5 rounded-full bg-surface/90 px-2 py-0.5 text-[11px] font-semibold text-muted ring-1 ring-edge backdrop-blur-sm">
            Check
          </span>
        ) : null}
        {selected !== undefined && (
          <span
            aria-hidden
            className={`absolute right-1.5 top-1.5 flex size-6 items-center justify-center rounded-full ring-1 ${
              selected ? "bg-accent text-accent-ink ring-accent" : "bg-surface/90 ring-edge"
            }`}
          >
            {selected && (
              <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
                <path d="m5 13 4 4 10-10" />
              </svg>
            )}
          </span>
        )}
      </div>

      <div className="px-2.5 py-2">
        <p
          className={`truncate text-[13px] font-medium leading-tight ${
            item.labelState === "pending" ? "text-muted" : ""
          }`}
        >
          {item.labelState === "pending" ? "Reading the photo…" : item.name}
        </p>
        <div className="mt-1 flex items-center gap-1.5">
          {item.colors.slice(0, 3).map((c, i) => (
            <span
              key={`${c.hex}-${i}`}
              title={c.name}
              className="size-2.5 shrink-0 rounded-full ring-1 ring-black/10"
              style={{ backgroundColor: c.hex }}
            />
          ))}
          <span className="truncate text-[11px] text-muted">
            {CATEGORY_LABELS[item.category as Category]}
            {/* Said on the card so Select mode shows what is already tagged. */}
            {/* Exceptions only: the default (Not for work) is most of the closet and earns no ink. */}
            {item.wearType && item.wearType !== DEFAULT_WEAR_TYPE
              ? ` · ${WEAR_TYPE_LABELS[item.wearType as WearType]}`
              : ""}
          </span>
        </div>
      </div>
    </>
  );
}
