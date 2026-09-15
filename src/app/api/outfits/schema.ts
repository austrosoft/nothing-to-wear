/**
 * Request shapes for the outfit routes. Not a route file — Next only treats
 * `route.ts` as a handler, so this is just a module both handlers import.
 */
import { z } from "zod";
import { MULTI_SLOTS, OUTFIT_SLOTS, type OutfitSlot } from "@/lib/taxonomy";

export const PieceSchema = z.object({
  itemId: z.string().min(1).max(40),
  slot: z.enum([...OUTFIT_SLOTS]),
  styleNote: z.string().max(200).nullish(),
  sortOrder: z.number().int().min(0).max(999).optional(),
});

export type PieceInput = z.infer<typeof PieceSchema>;

/**
 * `outfit_items` is keyed on (outfit, item), so the same garment twice would
 * fail at the database with a 500. And a slot that holds one piece holding two
 * is a bug in the caller, not something to silently half-apply.
 */
const PiecesSchema = z
  .array(PieceSchema)
  .max(24)
  .superRefine((pieces, ctx) => {
    const seenItems = new Set<string>();
    const perSlot = new Map<OutfitSlot, number>();

    for (const piece of pieces) {
      if (seenItems.has(piece.itemId)) {
        ctx.addIssue({
          code: "custom",
          message: `the same piece appears twice (${piece.itemId})`,
        });
      }
      seenItems.add(piece.itemId);
      perSlot.set(piece.slot, (perSlot.get(piece.slot) ?? 0) + 1);
    }

    for (const [slot, count] of perSlot) {
      if (count > 1 && !MULTI_SLOTS.has(slot)) {
        ctx.addIssue({
          code: "custom",
          message: `the ${slot} slot holds one piece, got ${count}`,
        });
      }
    }
  });

export const CreateOutfitSchema = z.object({
  name: z.string().min(1).max(120),
  occasion: z.string().max(200).nullish(),
  rationale: z.string().max(2000).nullish(),
  notes: z.string().max(2000).nullish(),
  source: z.enum(["manual", "ai"]).default("manual"),
  pieces: PiecesSchema.min(1, "an outfit needs at least one piece"),
});

/**
 * Everything optional: this is a PATCH. `worn: true` is the wear-tracking
 * gesture — "I wore this today" — and composes with an ordinary edit.
 */
export const UpdateOutfitSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  occasion: z.string().max(200).nullish(),
  notes: z.string().max(2000).nullish(),
  rating: z.number().int().min(1).max(5).nullish(),
  pieces: PiecesSchema.optional(),
  worn: z.boolean().optional(),
});

export const ListOutfitsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).optional(),
});
