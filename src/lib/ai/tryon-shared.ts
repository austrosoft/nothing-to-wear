/**
 * Try-on, the CLIENT-SAFE half (tryon-01). The screen needs the filler names
 * and the price estimate; `tryon.ts` pulls in sharp, the database and fetch.
 *
 * TEMPORARY EXPERIMENT. Open to any signed-in account by the owner's decision
 * on 2 Oct 2026, so he can test it on the primary user's account as well as his own.
 * It is unlinked from the tab bar and is to be removed or gated later.
 */
import type { TryOnCore } from "@/lib/taxonomy";

/**
 * What goes on the body where a look leaves a gap. Never nudity: a look with
 * no shoes gets white sneakers, not bare feet, and a jacket with no top is
 * worn over a white tee. Neutral on purpose — the filler should be the least
 * interesting thing in the picture.
 *
 * `label` is what the screen says ("Filled in: white tee"); `prompt` is what
 * the model is told to draw.
 */
export const TRYON_FILLERS: Record<TryOnCore, { label: string; prompt: string }> = {
  top: { label: "white tee", prompt: "a plain white crew-neck t-shirt" },
  bottom: { label: "grey trousers", prompt: "plain mid-grey straight-leg trousers" },
  shoes: { label: "white sneakers", prompt: "plain white low-top sneakers" },
};

/** What the route answers with. */
export interface TryOnResult {
  /** `data:image/...;base64,...` — never stored anywhere. */
  image: string;
  outfitId: string;
  outfitName: string;
  /** Labels from TRYON_FILLERS for the slots the look did not cover. */
  filled: string[];
  seconds: number;
  /** Priced from PRICES; null when the model has no price row. */
  dollars: number | null;
  model: string;
}

/** "~4¢", "~12¢", "$1.20", or "?" when unpriced. */
export function formatCost(dollars: number | null): string {
  if (dollars === null) return "?";
  const cents = dollars * 100;
  if (cents < 100) return `~${Math.max(1, Math.round(cents))}¢`;
  return `$${dollars.toFixed(2)}`;
}
