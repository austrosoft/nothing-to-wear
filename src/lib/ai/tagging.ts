import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { getClient, MODEL } from "./client";
import { GarmentAnalysisSchema, type GarmentAnalysis } from "./schemas";
import { hasVariant, readVariant, toClaudeImageSource } from "@/lib/storage/images";
import { extractPalette, type PaletteEntry } from "@/lib/vision/palette";
import {
  CATEGORIES,
  FITS,
  FORMALITY_LABELS,
  PATTERNS,
  SEASONS,
  WARMTH_LABELS,
} from "@/lib/taxonomy";

/**
 * Stable across every call, so it sits in front of the cache breakpoint and
 * repeat tagging only pays for the new photo. Built from the taxonomy module so
 * the prompt can never drift from what the database accepts.
 */
const SYSTEM_PROMPT = `You catalogue garments for a personal wardrobe app. Given photos of a single item of clothing, you record what it is with the precision of someone who will later have to build outfits from your notes alone.

Controlled vocabularies — use these exact values:
- category: ${CATEGORIES.join(", ")}
- pattern: ${PATTERNS.join(", ")}
- fit: ${FITS.join(", ")}, or null
- seasons: any of ${SEASONS.join(", ")}
- formality: ${Object.entries(FORMALITY_LABELS)
  .map(([n, label]) => `${n} ${label.toLowerCase()}`)
  .join(", ")}
- warmth: ${Object.entries(WARMTH_LABELS)
  .map(([n, label]) => `${n} ${label.toLowerCase()}`)
  .join(", ")}

Rules:
- Describe only the garment in focus. If a photo shows a person wearing several pieces, catalogue the one that is clearly the subject and ignore the rest.
- Never invent a brand, size or care instruction. Report those only when text is legible in the photo; otherwise null.
- Seasons means genuinely wearable, not theoretically possible. A linen shirt is spring and summer, not all four.
- styleDescription is the field that matters most. It is the only thing the stylist sees when deciding whether this piece belongs in an outfit, so write about silhouette, texture, how the colour behaves next to other colours, and the occasions it suits. Avoid restating the structured fields.
- Set confidence below 0.5 when the photo is blurry, badly lit, or the garment is folded such that you are guessing at its shape.
- uprightRotation is about the garment, not the photo. Cameras record which way they were held; nothing records which way a jumper was lying on a rug. Say what turn would put its neckline or waistband at the top, so every piece in the closet hangs the same way.`;

function paletteHint(palette: PaletteEntry[]) {
  if (!palette.length) return "";
  const measured = palette
    .map((p) => `${p.hex} (${Math.round(p.weight * 100)}% of the garment)`)
    .join(", ");
  return `\n\nColours measured from the pixels of this garment: ${measured}. Use these hex values verbatim in the colors field, ordered as given, and supply the human-readable name for each. Drop any that are clearly background or shadow rather than the garment itself.`;
}

export interface AnalyzeOptions {
  /** Anything the user already typed — a brand, "it's my mum's", etc. */
  hint?: string;
}

/**
 * The "AI labelling" stage: photos in, structured garment record out.
 * Uses the cutout rendition when one exists — a garment on a transparent
 * background is read far more reliably than one on a patterned duvet.
 */
export async function analyzeGarment(
  imageIds: string[],
  options: AnalyzeOptions = {},
): Promise<GarmentAnalysis> {
  if (!imageIds.length) throw new Error("analyzeGarment requires at least one image");

  const client = getClient();
  const ids = imageIds.slice(0, 3);

  const sources = await Promise.all(
    ids.map(async (id) => {
      const variant = (await hasVariant(id, "cutout")) ? "cutout" : "full";
      return toClaudeImageSource(id, variant);
    }),
  );

  // Palette comes from the cutout when available so we measure fabric, not floor.
  const primaryVariant = (await hasVariant(ids[0], "cutout")) ? "cutout" : "full";
  const primaryBuffer = await readVariant(ids[0], primaryVariant);
  const palette = primaryBuffer ? await extractPalette(primaryBuffer) : [];

  const instruction =
    ids.length > 1
      ? `These ${ids.length} photos are all of the same garment from different angles. Catalogue it.`
      : "Catalogue this garment.";

  const response = await client.messages.parse({
    model: MODEL,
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
          ...sources.map((source) => ({ type: "image" as const, source })),
          {
            type: "text" as const,
            text:
              instruction +
              paletteHint(palette) +
              (options.hint ? `\n\nThe owner adds: ${options.hint}` : ""),
          },
        ],
      },
    ],
  });

  if (!response.parsed_output) {
    throw new Error("Claude returned no structured analysis for this garment");
  }
  return response.parsed_output;
}
