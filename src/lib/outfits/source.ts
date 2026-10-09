/**
 * Who made an outfit (outfit-edit-01). CLIENT-SAFE: imports nothing.
 *
 * `outfits.source` is free text (no CHECK in 001), and three values mean
 * something:
 *   - `manual`      she built it in Mix & match
 *   - `ai`          the stylist made it and she saved it as it was
 *   - `ai_inspired` the stylist made it and she has since changed its PIECES
 *
 * Dominik, 9 Oct: an AI look she has edited is no longer the stylist's look,
 * and saying "AI created" over a set she chose would be claiming her work.
 * Only the set of garments counts — a rename is not a different outfit — and
 * the move is one way: once inspired, always inspired. A manual look never
 * becomes AI anything, however much it changes.
 */
export type OutfitSource = "manual" | "ai" | "ai_inspired";

/** Either AI state: the stylist wrote it, whether or not she changed it since. */
export function isAiSource(source: string | null | undefined): boolean {
  return source === "ai" || source === "ai_inspired";
}

/** What `source` becomes when an edit changed the set of pieces. */
export function sourceAfterPieceChange(source: string): string {
  return isAiSource(source) ? "ai_inspired" : source;
}

/** The small label on cards and the outfit page. Null: nothing is shown. */
export function sourceLabel(source: string | null | undefined): string | null {
  if (source === "ai") return "AI created";
  if (source === "ai_inspired") return "AI inspired";
  return null;
}

/**
 * What Put away (the archive) means, said next to the action and on the page
 * it leads to. Here rather than in the client component so a server page can
 * read it as a string.
 */
export const PUT_AWAY_MEANS = "Not right for now. Kept with its wear history; bring it back any time.";
