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

export function OutfitSourceTag({ source }: { source: string }) {
  const ai = source === "ai";
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${
        ai ? "bg-accent text-accent-ink" : "border border-edge bg-sunk text-muted"
      }`}
    >
      {ai ? "AI-styled" : "Hand-made"}
    </span>
  );
}
