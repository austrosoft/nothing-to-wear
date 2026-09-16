import { z } from "zod";
import { CATEGORIES, COLOR_NAMES, FITS, PATTERNS, SEASONS } from "@/lib/taxonomy";

/**
 * Shape the vision pass returns for a single garment. Kept to plain
 * enums/strings/numbers so it survives strict JSON-schema validation, and
 * `.nullable()` rather than `.optional()` so every field is always present.
 */
export const GarmentAnalysisSchema = z.object({
  name: z
    .string()
    .describe("Short human name for the piece, e.g. 'Navy linen button-down'. Max 6 words."),
  category: z.enum([...CATEGORIES]),
  subcategory: z
    .string()
    .describe("Specific garment type, e.g. 'oxford shirt', 'chelsea boot', 'wide-leg trouser'."),
  brand: z.string().nullable().describe("Only if a label or logo is legible. Otherwise null."),
  colors: z
    .array(
      z.object({
        name: z
          .enum([...COLOR_NAMES])
          .describe(
            "The closest colour in the vocabulary. Never a compound or a shade of your own.",
          ),
        hex: z
          .string()
          .describe(
            "Hex '#rrggbb' of the colour as it actually appears on this garment — the " +
              "measured value when one was supplied, otherwise your own reading. This is " +
              "the true shade, not the vocabulary's swatch.",
          ),
      }),
    )
    .describe(
      "Dominant colours, most prominent first, at most three. One entry for a solid " +
        "piece. Never list the same vocabulary colour twice: if two measured shades fall " +
        "under one name, keep the more prominent one only.",
    ),
  pattern: z.enum([...PATTERNS]),
  material: z.string().nullable().describe("Best guess at fabric, e.g. 'cotton', 'wool blend'."),
  formality: z
    .number()
    .int()
    .min(1)
    .max(5)
    .describe("1 loungewear, 2 casual, 3 smart casual, 4 business or dressy, 5 formal."),
  warmth: z
    .number()
    .int()
    .min(1)
    .max(5)
    .describe("1 hot weather only, 3 year round, 5 deep winter."),
  seasons: z.array(z.enum([...SEASONS])).describe("Seasons this is genuinely wearable in."),
  fit: z.enum([...FITS]).nullable(),
  size: z.string().nullable().describe("Only if a size tag is legible."),
  care: z.string().nullable().describe("Only if a care label is legible."),
  styleDescription: z
    .string()
    .describe(
      "Two or three sentences on how this piece styles: what it pairs with, the mood it carries, " +
        "when to reach for it. This is the text the stylist reads when building outfits, so be " +
        "concrete about silhouette, texture and colour behaviour.",
    ),
  uprightRotation: z
    .enum(["0", "90", "180", "270"])
    .describe(
      "Degrees clockwise this photo must be turned for the garment to stand upright — " +
        "neckline, waistband or toe-to-heel line at the top. Judge the garment itself, " +
        "not the photo's framing: a t-shirt lying sideways on a floor needs turning even " +
        "though the photo is the right way up. Answer 0 when it is already upright.",
    ),
  confidence: z
    .number()
    .min(0)
    .max(1)
    .describe("How confident you are overall. Below 0.5 means the photo was hard to read."),
});

export type GarmentAnalysis = z.infer<typeof GarmentAnalysisSchema>;
