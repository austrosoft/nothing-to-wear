import { sourceLabel } from "@/lib/outfits/source";

/**
 * Small shared bits of outfit chrome: who made the look, and when it was last
 * worn. Server-safe and pure, like the board itself.
 */

/** Unix seconds → a short, locale-stable date. */
export function formatOutfitDate(seconds: number): string {
  return new Date(seconds * 1000).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** `null` when the outfit has never been worn — nothing worth showing. */
export function wearSummary(wearCount: number, lastWornAt: number | null): string | null {
  if (!wearCount && !lastWornAt) return null;
  const worn = wearCount === 1 ? "Worn once" : `Worn ${wearCount} times`;
  return lastWornAt ? `${worn} · last on ${formatOutfitDate(lastWornAt)}` : worn;
}

/**
 * "✦ AI created" / "✦ AI inspired", and NOTHING for a look she built
 * (outfit-edit-01). Tinted, never the solid accent: it is a fact about the
 * look, not the next tap. "Hand-made" on every manual card was a label on the
 * default case, which is the marker-that-never-varies problem.
 */
export function OutfitSourceTag({ source }: { source: string }) {
  const label = sourceLabel(source);
  if (!label) return null;
  return (
    <span
      data-testid="outfit-source"
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] px-2 py-0.5 text-[11px] font-medium text-accent"
    >
      <span aria-hidden>✦</span> {label}
    </span>
  );
}
