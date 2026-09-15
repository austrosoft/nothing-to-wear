import { z } from "zod";
import { CATEGORIES, FITS, ITEM_STATUSES, PATTERNS, SEASONS } from "@/lib/taxonomy";

export const ColorSchema = z.object({
  name: z.string().min(1).max(40),
  hex: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "must be a #rrggbb hex colour")
    .transform((h) => h.toLowerCase()),
});

/** Fields a user (or the review form) may set on an item. */
export const ItemWriteSchema = z.object({
  name: z.string().min(1).max(120),
  category: z.enum([...CATEGORIES]),
  subcategory: z.string().max(80).nullish(),
  brand: z.string().max(80).nullish(),
  colors: z.array(ColorSchema).max(6).optional(),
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
  /** Cleared to 0 the moment a human confirms the AI's guesses. */
  aiGenerated: z.number().int().min(0).max(1).optional(),
});

export const CreateItemSchema = ItemWriteSchema.extend({
  imageIds: z.array(z.string()).default([]),
});

/** Every field optional for PATCH. */
export const UpdateItemSchema = ItemWriteSchema.partial();

export const ListQuerySchema = z.object({
  category: z.enum([...CATEGORIES]).optional(),
  status: z.enum([...ITEM_STATUSES]).optional(),
  q: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
});
