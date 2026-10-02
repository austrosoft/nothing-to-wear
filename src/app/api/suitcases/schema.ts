/** Request shapes for the suitcase routes. Not a route file. */
import { z } from "zod";

export const SuitcaseNameSchema = z.object({
  name: z.string().trim().min(1, "Give the suitcase a name").max(60),
});

export const PackedSchema = z.object({
  itemId: z.string().min(1).max(40),
  packed: z.boolean(),
});

export const OutfitSuitcasesSchema = z.object({
  suitcaseIds: z.array(z.string().min(1).max(40)).max(100),
});

export const SuitcaseOutfitsSchema = z.object({
  outfitIds: z.array(z.string().min(1).max(40)).max(500),
});
