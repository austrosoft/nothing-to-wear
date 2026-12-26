import Link from "next/link";
import OutfitBoard from "@/components/OutfitBoard";
import { imageUrl } from "@/lib/images/url";
import { lookMeta, type BetaLook } from "@/lib/outfits/beta";
import { OutfitSourceTag } from "@/components/OutfitMeta";

/**
 * One look in the outfits beta: a small flat-lay with the caption BESIDE it,
 * so a phone shows four looks where the classic list shows one, and each is
 * still recognisable by its pieces rather than by its name alone.
 *
 * Imports nothing server-side (OutfitBoard is pure), so the client list and
 * the server-rendered suitcase page draw the same card.
 */
export default function LookCard({
  look,
  href,
  suitcaseNames,
  matched = [],
  brand,
  noteHit,
  askedHit,
  footer,
}: {
  look: BetaLook;
  href: string;
  /** suitcase id → name, for the tags. */
  suitcaseNames: Record<string, string>;
  /** Item ids the search matched — named and outlined in the caption. */
  matched?: string[];
  /** The brand a search resolved to, highlighted where it appears. */
  brand?: string | null;
  /** When only a wear note matched, the note — so the hit is explained. */
  noteHit?: string | null;
  /** When what she asked the stylist for matched, the request. */
  askedHit?: string | null;
  /**
   * A control belonging to this card (a suitcase's day). Outside the link, in
   * the same card: a button inside an <a> is neither.
   */
  footer?: React.ReactNode;
}) {
  const hit = look.pieces.find((p) => matched.includes(p.itemId));
  const more = matched.length - (hit ? 1 : 0);
  const tags = look.suitcaseIds.map((id) => suitcaseNames[id]).filter(Boolean);

  const link = (
    <Link
      href={href}
      className={`${footer ? "" : "card "}flex min-w-0 gap-3 p-2 active:opacity-70`}
      data-testid="beta-look"
      data-look-id={look.id}
    >
      <div className="relative w-[104px] shrink-0">
        <OutfitBoard
          variant="chip"
          className="rounded-xl"
          items={look.pieces.map((p) => ({ itemId: p.itemId, imageId: p.imageId, slot: p.slot, layer: p.layer, name: p.name }))}
        />
        {/*
          The kept "on you" picture (preview-01), a small inset in the
          collage's corner with its own border so it reads as a separate
          photo: the pieces stay the hero, and the card gains no column (a
          third column pushed long names off a 430px screen). No button here —
          the look opens on a tap, and Preview/Regenerate live there. `chip`
          is cut for this box when the preview is made.
        */}
        {look.previewImageId && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl(look.previewImageId, "chip")}
            alt="On you"
            loading="lazy"
            className="absolute bottom-1 right-1 h-12 w-9 rounded-md border-2 border-surface bg-sunk object-cover shadow-[0_1px_3px_rgba(0,0,0,0.25)]"
            data-testid="beta-look-preview"
          />
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col py-1 pr-1">
        <p className="truncate text-[15px] font-medium leading-tight">{look.name}</p>
        <p className="mt-1 truncate text-[12px] text-muted">{lookMeta(look)}</p>

        {/* What the search found, named — then the outline shows which. */}
        {hit && (
          <div className="mt-2 flex min-w-0 items-center gap-2" data-testid="beta-match">
            <div className="cutout-bg size-8 shrink-0 overflow-hidden rounded-lg ring-2 ring-accent">
              {hit.imageId && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={imageUrl(hit.imageId, "chip")} alt="" loading="lazy" className="size-full object-contain p-0.5" />
              )}
            </div>
            <p className="min-w-0 flex-1 truncate text-[12px] text-muted">
              {hit.brand && (
                <>
                  <mark className={`rounded px-1 ${brand ? "bg-accent/15 font-medium text-ink" : "bg-transparent px-0 text-ink"}`}>
                    {hit.brand}
                  </mark>{" "}
                </>
              )}
              {hit.name}
              {more > 0 && <span> · +{more}</span>}
            </p>
          </div>
        )}
        {!hit && askedHit && (
          <p className="mt-2 line-clamp-2 text-[12px] italic text-muted" data-testid="beta-match">
            You asked: “{askedHit}”
          </p>
        )}
        {!hit && !askedHit && noteHit && (
          <p className="mt-2 line-clamp-2 text-[12px] italic text-muted" data-testid="beta-match">
            Your note: “{noteHit}”
          </p>
        )}

        <div className="mt-auto flex flex-wrap gap-1.5 pt-2">
          {/* outfit-edit-01: AI created / AI inspired, nothing for hers. */}
          <OutfitSourceTag source={look.source} />
          {tags.map((name) => (
            <span
              key={name}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-edge bg-sunk px-2 py-0.5 text-[11px] font-medium text-muted"
            >
              <SuitcaseIcon className="size-3 shrink-0" />
              <span className="truncate">{name}</span>
            </span>
          ))}
        </div>
      </div>

    </Link>
  );

  if (!footer) return link;
  return (
    <div className="card min-w-0">
      {link}
      <div className="border-t border-edge">{footer}</div>
    </div>
  );
}

export function SuitcaseIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="3.5" y="7.5" width="17" height="12" rx="2.5" />
      <path d="M9 7.5V5.5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5.5v2" />
    </svg>
  );
}

/**
 * A 2x2 of piece images — a suitcase's cover. The 14% padding keeps each
 * image box at or under 64px in the 2-up grid, which is what the `chip`
 * rendition is cut for (CLAUDE.md, the three cut sizes).
 */
export function SuitcaseCover({ images, className = "" }: { images: string[]; className?: string }) {
  return (
    <div className={`grid grid-cols-2 gap-0.5 overflow-hidden rounded-xl ${className}`}>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="aspect-square bg-sunk">
          {images[i] && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={imageUrl(images[i], "chip")} alt="" loading="lazy" className="size-full object-contain p-[14%]" />
          )}
        </div>
      ))}
    </div>
  );
}
