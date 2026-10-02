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

/** A kept preview of one set of garments (preview-01), as a screen draws it. */
export interface LookPreview {
  imageId: string;
  /** `/api/images/<id>?v=full` — owned, served with its ownership check. */
  url: string;
  /** Labels from TRYON_FILLERS for the slots drawn in. */
  filled: string[];
  /** False when it was made from a photo she has since changed. */
  fromCurrentPhoto: boolean;
}

/** Everything the control needs before any tap, with no model call. */
export interface LookPreviewState {
  preview: LookPreview | null;
  hasPhoto: boolean;
  /** "~4¢". */
  estimate: string;
  /** False when the server has no Gemini key — the tap would be a 503. */
  configured: boolean;
}

/** What POST /api/try-on/preview answers with. */
export interface PreviewResult extends LookPreview {
  /** True when the kept one came back and nothing was spent. */
  cached: boolean;
  /** 0 when cached. */
  seconds: number;
  /** Null when cached, or when the model has no price row. */
  dollars: number | null;
}
