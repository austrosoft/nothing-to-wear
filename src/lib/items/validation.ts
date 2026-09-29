import { z } from "zod";
import {
  CATEGORIES,
  dedupeColors,
  FITS,
  ITEM_STATUSES,
  normalizeColorName,
  PATTERNS,
  SEASONS,
  WEAR_TYPES,
} from "@/lib/taxonomy";

/**
 * A colour is a vocabulary name plus the shade actually measured from the
 * garment. The name is normalised rather than rejected: items catalogued before
 * the vocabulary existed carry prose names like "near-black navy", and a PATCH
 * that touches one of them must not 400 over a field the user did not edit.
 */
export const ColorSchema = z
  .object({
    name: z.string().min(1).max(40),
    hex: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, "must be a #rrggbb hex colour")
      .transform((h) => h.toLowerCase()),
  })
  .transform(({ name, hex }) => ({ name: normalizeColorName(name, hex), hex }));

/**
 * Two photos of one garment can both report "navy", so collapse before storing.
 * Extras past six are dropped rather than rejected — the cap is a display
 * budget, and failing a save over it would be the wrong trade.
 */
export const ColorsSchema = z
  .array(ColorSchema)
  .max(24)
  .transform((colors) => dedupeColors(colors).slice(0, 6));

/** Fields a user (or the review form) may set on an item. */
export const ItemWriteSchema = z.object({
  name: z.string().min(1).max(120),
  category: z.enum([...CATEGORIES]),
  subcategory: z.string().max(80).nullish(),
  brand: z.string().max(80).nullish(),
  colors: ColorsSchema.optional(),
  pattern: z.enum([...PATTERNS]).nullish(),
  material: z.string().max(80).nullish(),
  formality: z.number().int().min(1).max(5).optional(),
  warmth: z.number().int().min(1).max(5).optional(),
  seasons: z.array(z.enum([...SEASONS])).optional(),
  fit: z.enum([...FITS]).nullish(),
  size: z.string().max(40).nullish(),
  status: z.enum([...ITEM_STATUSES]).optional(),
  notes: z.string().max(2000).nullish(),
  care: z.string().max(500).nullish(),
  styleDescription: z.string().max(2000).nullish(),
  primaryImageId: z.string().nullish(),
  /**
   * Present only when she changed it — its presence is what marks
   * `wear_type_source = 'her'`. Null resets to the app's Anytime (019).
   */
  wearType: z.enum([...WEAR_TYPES]).nullish(),
  /** Cleared to 0 the moment a human confirms the AI's guesses. */
  aiGenerated: z.number().int().min(0).max(1).optional(),
});

export const CreateItemSchema = ItemWriteSchema.extend({
  imageIds: z.array(z.string()).default([]),
});

/** Every field optional for PATCH. */
export const UpdateItemSchema = ItemWriteSchema.partial();

/**
 * Set the wear type on many garments at once — the closet's Select mode.
 * Tagging 172 garments one at a time is the feature failing.
 */
export const BulkWearTypeSchema = z.object({
  ids: z.array(z.string().min(1).max(40)).min(1).max(1000),
  wearType: z.enum([...WEAR_TYPES]).nullable(),
});

export const ListQuerySchema = z.object({
  category: z.enum([...CATEGORIES]).optional(),
  status: z.enum([...ITEM_STATUSES]).optional(),
  q: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
});
