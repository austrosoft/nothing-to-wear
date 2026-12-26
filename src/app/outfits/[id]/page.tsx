import Link from "next/link";
import { notFound } from "next/navigation";
import OutfitBoard from "@/components/OutfitBoard";
import { PageHeader, Screen } from "@/components/PageHeader";
import {
  formatOutfitDate,
  OutfitSourceTag,
  wearSummary,
} from "@/components/OutfitMeta";
import {
  getOutfit,
  noteSuggestions,
  toBoardItems,
  wearsFor,
  type Outfit,
} from "@/lib/outfits/repo";
import { currentAccountId, wearNotesEnabled } from "@/lib/accounts";
import { lookPreviewState } from "@/lib/ai/tryon";
import LookPreview from "@/components/LookPreview";
import WearLog from "./WearLog";
import { ArchivedBanner, EditPiecesChip, OutfitEndActions } from "@/components/OutfitArchive";
import { imageUrl } from "@/lib/images/url";
import { CATEGORY_LABELS, OUTFIT_SLOTS } from "@/lib/taxonomy";
import AddToSuitcase from "@/components/outfits-beta/AddToSuitcase";
import { listSuitcases, suitcasesForOutfit } from "@/lib/outfits/suitcases";

/**
 * Where Back goes when the look was opened from the outfits beta or one of
 * its suitcases. Only those two shapes of path are honoured; anything else in
 * `?back=` is ignored, so the parameter cannot send anyone off the app.
 */
function betaBack(back: string | undefined): string | null {
  if (!back) return null;
  return /^\/outfits\/(beta|suitcases\/[A-Za-z0-9_-]{1,40})(\?[^\s#]*)?$/.test(back) ? back : null;
}

export const dynamic = "force-dynamic";

export default async function OutfitPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ back?: string }>;
}) {
  const { id } = await params;
  const fromBeta = betaBack((await searchParams).back);
  const outfit = await getOutfit(id);
  if (!outfit) notFound();

  // Read the pieces down the body the way the board draws them.
  const pieces = [...outfit.pieces].sort(
    (a, b) => OUTFIT_SLOTS.indexOf(a.slot) - OUTFIT_SLOTS.indexOf(b.slot),
  );
  const worn = wearSummary(outfit.wearCount, outfit.lastWornAt);
  const accountId = await currentAccountId();
  const hasBrief = Boolean(outfit.occasion || outfit.rationale);
  /*
    "ON YOU" (preview-01): explain it, then show it — Dominik, of the stylist
    first and then "everywhere". Directly after You asked / Why this works;
    with no such card, right before the pieces list. Same width as the clothes.
  */
  const onYouSection = (state: Awaited<ReturnType<typeof lookPreviewState>> | null) =>
    state && (
      <div className="mt-4">
        <LookPreview itemIds={outfit.pieces.map((p) => p.itemId)} lookName={outfit.name} initial={state} />
      </div>
    );
  const [wears, wearNotesOn, suggestions, suitcases, inSuitcases, onYou] = await Promise.all([
    wearsFor(id),
    wearNotesEnabled(),
    // Her own past phrasings, not a list we wrote. Empty for the first few
    // weeks, which is correct — there is no shortcut until she has typed.
    noteSuggestions(),
    listSuitcases(),
    suitcasesForOutfit(id),
    // The kept "on you" picture of exactly these pieces (preview-01), if any.
    outfit.pieces.length ? lookPreviewState(accountId, outfit.pieces.map((p) => p.itemId)) : Promise.resolve(null),
  ]);

  return (
    <>
      {/* The name lives in the header row — a hero title here would push the
          board, which is the entire point of this screen, below the fold. */}
      <PageHeader
        title={outfit.name}
        /*
          Always the date. This used to be her request, cut off by the
          header's one-line truncate — "prompt user used is cut off no way to
          see which is useless". The request now reads in full in the card
          below, and the header keeps its one 52px row.
        */
        subtitle={`Saved ${formatOutfitDate(outfit.createdAt)}`}
        // An archived look came from the archive, so back goes there.
        back={
          outfit.archivedAt
            ? { href: "/outfits/archive", label: "Back to Put away" }
            : fromBeta
              ? { href: fromBeta, label: "Back" }
              : { href: "/outfits", label: "Back to outfits" }
        }
        /*
          No header action since outfit-edit-01. Edit pieces sits under the
          board; Put away for later and Get rid of are rows at the foot of
          the page (outfit-actions-02), each with the line saying what it
          means.
        */
      />

      <Screen>
        {outfit.archivedAt && (
          <ArchivedBanner id={outfit.id} since={formatOutfitDate(outfit.archivedAt)} />
        )}

        <OutfitBoard
          items={toBoardItems(outfit)}
          className="border border-edge"
        />

        <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[12px] text-muted">
          <OutfitSourceTag source={outfit.source} />
          {/* The saved date is the header's subtitle now; one copy is enough. */}
          {worn && <span>{worn}</span>}
        </div>

        <EditPiecesChip id={outfit.id}>
          {/* Not offered on an archived look: it is out of every list a
              suitcase draws from. */}
          {!outfit.archivedAt && (
            <AddToSuitcase
              outfitId={outfit.id}
              suitcases={suitcases.map((s) => ({ id: s.id, name: s.name, lookCount: s.outfitIds.length }))}
              current={inSuitcases ?? []}
            />
          )}
        </EditPiecesChip>

        {/*
          HER REQUEST, IN FULL, wrapped and never clamped: it is the brief the
          look was built for, and half a sentence of it is no use. Above the
          rationale, because the rationale answers it.
        */}
        {(outfit.occasion || outfit.rationale) && (
          <div className="card mt-3 space-y-3 p-3.5" data-testid="outfit-brief">
            {outfit.occasion && (
              <div className="space-y-1">
                <p className="label mb-0">You asked</p>
                <p className="whitespace-pre-line break-words text-[13px] leading-relaxed">
                  {outfit.occasion}
                </p>
              </div>
            )}
            {outfit.rationale && (
              <div className="space-y-1">
                <p className="label mb-0">Why this works</p>
                <p className="text-[13px] leading-relaxed">{outfit.rationale}</p>
              </div>
            )}
          </div>
        )}
        {hasBrief && onYouSection(onYou)}

        {outfit.notes && (
          <p className="mt-3 text-[13px] leading-relaxed text-muted">
            {outfit.notes}
          </p>
        )}

        {!hasBrief && onYouSection(onYou)}

        <div className="mt-4">
          {pieces.length > 0 && (
            <p className="label">
              {pieces.length} {pieces.length === 1 ? "piece" : "pieces"}
            </p>
          )}
          {pieces.length === 0 ? (
            // Either nothing was ever added, or the pieces have since left the
            // closet — the repo drops those rather than showing a gap.
            <p className="text-[13px] text-muted">No pieces in this look.</p>
          ) : (
            <ul className="space-y-2">
              {pieces.map((piece) => (
                <PieceRow key={`${piece.itemId}-${piece.slot}`} piece={piece} />
              ))}
            </ul>
          )}
        </div>

        {/* Last, deliberately. This screen is for looking at the outfit; the
            log is what you came back to do AFTER wearing it, and putting it
            above the pieces would push the board's own list below the fold. */}
        <WearLog
          outfitId={outfit.id}
          initial={wears}
          wearNotesOn={wearNotesOn}
          suggestions={suggestions}
        />

        {/* The end of the look's life on this page, at the end of the page:
            read the look and its history first (outfit-actions-02). */}
        <OutfitEndActions id={outfit.id} archived={Boolean(outfit.archivedAt)} after={fromBeta ?? "/outfits"} />
      </Screen>
    </>
  );
}

function PieceRow({ piece }: { piece: Outfit["pieces"][number] }) {
  const imageId = piece.item.primaryImageId ?? piece.item.imageIds[0];

  return (
    <li>
      <Link
        href={`/closet/${piece.itemId}`}
        className="card flex items-center gap-3 p-2 active:opacity-70"
      >
        <div className="cutout-bg size-14 shrink-0 overflow-hidden rounded-xl">
          {imageId ? (
            // Plain <img>: the renditions are already sized by sharp, and the
            // Next optimizer refuses local IPs — which is how the phone connects.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={imageUrl(imageId, "chip")}
              alt={piece.item.name}
              loading="lazy"
              className="size-full object-contain p-1"
            />
          ) : (
            <div className="flex size-full items-center justify-center text-[11px] text-muted">
              No photo
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-medium leading-tight">
            {piece.item.name}
          </p>
          <p className="mt-0.5 truncate text-[12px] text-muted">
            {[CATEGORY_LABELS[piece.slot], piece.item.brand]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {/* Wraps, where the name and the category above it truncate. A
              garment's name cut short is still recognisable; a styling tip cut
              short is advice you cannot follow, which is the same complaint as
              the proposal card in a quieter form. */}
          {piece.styleNote && (
            <p className="mt-0.5 text-[12px] italic leading-snug text-muted">
              {piece.styleNote}
            </p>
          )}
        </div>

        <svg
          viewBox="0 0 24 24"
          className="size-4 shrink-0 text-muted"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="m9 5 7 7-7 7" />
        </svg>
      </Link>
    </li>
  );
}
