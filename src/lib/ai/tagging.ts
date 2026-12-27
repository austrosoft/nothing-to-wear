import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { metered, type ModelFeature } from "./usage";
import { getClient, MODEL } from "./client";
import { usablePrimaryKey, withPrimaryKey } from "./gemini-keys";
import { GarmentAnalysisSchema, type GarmentAnalysis } from "./schemas";
import { hasVariant, readVariant, toClaudeImageSource } from "@/lib/storage/images";
import { extractPalette, type PaletteEntry } from "@/lib/vision/palette";
import {
  CATEGORIES,
  COLOR_NAMES,
  dedupeColors,
  CATEGORY_FITS,
  FORMALITY_LABELS,
  PATTERNS,
  SEASONS,
  warmthForPrompt,
} from "@/lib/taxonomy";

/**
 * Stable across every call, so it sits in front of the cache breakpoint and
 * repeat tagging only pays for the new photo. Built from the taxonomy module so
 * the prompt can never drift from what the database accepts.
 */
/**
 * The fit vocabularies, grouped, for the system prompt.
 *
 * Built from `CATEGORY_FITS` rather than written out, for the same reason the
 * rest of this prompt is built from the taxonomy: the prompt can never drift
 * from what the database accepts. Categories with no fit are named explicitly
 * as taking null — a vocabulary that simply omits them reads as an oversight,
 * and the model fills perceived gaps.
 */
function fitVocabularyForPrompt(): string {
  const groups = new Map<string, string[]>();
  const none: string[] = [];
  for (const [category, fits] of Object.entries(CATEGORY_FITS)) {
    if (!fits.length) {
      none.push(category);
      continue;
    }
    const key = fits.join(", ");
    groups.set(key, [...(groups.get(key) ?? []), category]);
  }
  const lines = [...groups.entries()].map(
    ([fits, categories]) => `for ${categories.join("/")}: ${fits}`,
  );
  lines.push(`for ${none.join("/")}: always null — these have no fit`);
  return lines.join("; ");
}

export const SYSTEM_PROMPT = `You catalogue garments for a personal wardrobe app. Given photos of a single item of clothing, you record what it is with the precision of someone who will later have to build outfits from your notes alone.

Controlled vocabularies — use these exact values:
- category: ${CATEGORIES.join(", ")}
- pattern: ${PATTERNS.join(", ")}
- fit: DEPENDS ON THE CATEGORY. ${fitVocabularyForPrompt()}
- seasons: any of ${SEASONS.join(", ")}
- colors[].name: ${COLOR_NAMES.join(", ")}
- formality: ${Object.entries(FORMALITY_LABELS)
  .map(([n, label]) => `${n} ${label.toLowerCase()}`)
  .join(", ")}
- warmth: ${[1, 2, 3, 4, 5].map((n) => `${n} ${warmthForPrompt(n)}`).join(", ")}

Rules:
- Describe only the garment in focus. If a photo shows a person wearing several pieces, catalogue the one that is clearly the subject and ignore the rest.
- Never invent a brand, size or care instruction. Report those only when text is legible in the photo; otherwise null.
- Seasons means genuinely wearable, not theoretically possible. A linen shirt is spring and summer, not all four.
- styleDescription is the field that matters most. It is the only thing the stylist sees when deciding whether this piece belongs in an outfit, so write about silhouette, texture, how the colour behaves next to other colours, and the occasions it suits. Avoid restating the structured fields.
- Colour has two halves and they do different jobs. The name is a bucket the owner taps in a list of twenty, so pick the nearest one and stop — "near-black navy" is navy, "oatmeal" is cream or beige. The hex is the shade as it really is, so keep it exact. Two shades that land in the same bucket are one entry, the more prominent one; use multicolour only when no two or three names would describe the piece. If the piece has a shade worth a better word than the bucket — dusty rose, oatmeal, forest — say that word in styleDescription, where the stylist reads it and its length costs nothing.
- Set confidence below 0.5 when the photo is blurry, badly lit, or the garment is folded such that you are guessing at its shape.
- uprightRotation is about the garment, not the photo. Cameras record which way they were held; nothing records which way a jumper was lying on a rug. Say what turn would put its neckline or waistband at the top, so every piece in the closet hangs the same way.`;

function paletteHint(palette: PaletteEntry[]) {
  if (!palette.length) return "";
  const measured = palette
    .map((p) => `${p.hex} (${Math.round(p.weight * 100)}% of the garment)`)
    .join(", ");
  return `\n\nColours measured from the pixels of this garment: ${measured}. Use these hex values verbatim in the colors field, ordered as given, and give each one the nearest name from the colour vocabulary. Drop any that are clearly background or shadow rather than the garment itself, and where two measured shades share a vocabulary name keep only the first.`;
}

export interface AnalyzeOptions {
  /** Anything the user already typed — a brand, "it's my mum's", etc. */
  hint?: string;
  /**
   * Whose closet and which feature, for the cost record (cost-01). Without an
   * account nothing is recorded — a call is never filed under a guessed one.
   */
  accountId?: string;
  feature?: ModelFeature;
}

/**
 * The "AI labelling" stage: photos in, structured garment record out.
 * Uses the cutout rendition when one exists — a garment on a transparent
 * background is read far more reliably than one on a patterned duvet.
 */
/**
 * The answer, plus the conditions it was produced under.
 *
 * The conditions travel with the answer because they change it — the same
 * photo at a smaller size lost a brand label the same model read at full size —
 * and because they are not recoverable afterwards: `MODEL` can be repointed and
 * whether a cutout existed depends on what had finished processing at the time.
 */
export interface AnalysisResult {
  analysis: GarmentAnalysis;
  model: string;
  /** The rendition the model was shown. */
  variant: string;
}

/** The photos and words one label request is made of, whichever model reads it. */
export async function prepareLabel(imageIds: string[], hint?: string) {
  if (!imageIds.length) throw new Error("labelling requires at least one image");
  const ids = imageIds.slice(0, 3);

  const sources = await Promise.all(
    ids.map(async (id) => {
      const variant = (await hasVariant(id, "cutout")) ? "cutout" : "full";
      return toClaudeImageSource(id, variant);
    }),
  );

  // Palette comes from the cutout when available so we measure fabric, not floor.
  const variant = (await hasVariant(ids[0], "cutout")) ? "cutout" : "full";
  const primaryBuffer = await readVariant(ids[0], variant);
  const palette = primaryBuffer ? await extractPalette(primaryBuffer) : [];

  const instruction =
    ids.length > 1
      ? `These ${ids.length} photos are all of the same garment from different angles. Catalogue it.`
      : "Catalogue this garment.";
  const text = instruction + paletteHint(palette) + (hint ? `\n\nThe owner adds: ${hint}` : "");
  // Every photo in a pass gets the same treatment, so the primary's variant
  // describes the request.
  return { sources, text, variant };
}

export type LabelInput = Awaited<ReturnType<typeof prepareLabel>>;

/** The labelling request itself, shared with the model comparison so both ask the same thing. */
export function labelWithClaude(model: string, input: LabelInput) {
  return getClient().messages.parse({
    model,
    max_tokens: 4000,
    system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
    output_config: {
      // Labelling is a perception task, not a reasoning one — low effort keeps
      // bulk closet imports cheap without hurting accuracy.
      effort: "low",
      format: zodOutputFormat(GarmentAnalysisSchema),
    },
    messages: [
      {
        role: "user",
        content: [
          ...input.sources.map((source) => ({ type: "image" as const, source })),
          { type: "text" as const, text: input.text },
        ],
      },
    ],
  });
}

async function readWithClaude(input: LabelInput, options: AnalyzeOptions) {
  const call = () => labelWithClaude(MODEL, input);
  const response = options.accountId
    ? await metered(options.accountId, options.feature ?? "label", MODEL, call)
    : await call();
  if (!response.parsed_output) {
    throw new Error("Claude returned no structured analysis for this garment");
  }
  return { analysis: response.parsed_output, model: MODEL };
}

/**
 * Labels run on Gemini while the primary key has credit (see gemini-keys.ts).
 * Null means Claude reads this one: no such key, its credit is gone, or this
 * read failed for any reason. A label must never be lost to saving a cent.
 */
async function readWithPrimaryCredit(input: LabelInput, options: AnalyzeOptions) {
  const key = await usablePrimaryKey();
  if (!key) return null;
  const { GEMINI_LABEL_MODEL: model, labelWithGemini } = await import("./gemini-label");
  const call = () => withPrimaryKey(key, (k) => labelWithGemini(model, input, k));
  try {
    const { analysis } = options.accountId
      ? await metered(options.accountId, options.feature ?? "label", model, call)
      : await call();
    return { analysis, model };
  } catch (err) {
    console.warn("[label] Gemini could not read it, Claude will:", err instanceof Error ? err.message : err);
    return null;
  }
}

export async function analyzeGarment(
  imageIds: string[],
  options: AnalyzeOptions = {},
): Promise<AnalysisResult> {
  // Before the photos are read off disk: no key means no point.
  getClient();
  const input = await prepareLabel(imageIds, options.hint);

  const { analysis, model } = (await readWithPrimaryCredit(input, options)) ?? (await readWithClaude(input, options));
  // The schema closes the vocabulary but cannot stop two photos of one garment
  // yielding "navy" twice. Collapse here, so nothing downstream has to.
  return {
    analysis: {
      ...analysis,
      colors: dedupeColors(analysis.colors).slice(0, 6),
    },
    model,
    variant: input.variant,
  };
}
