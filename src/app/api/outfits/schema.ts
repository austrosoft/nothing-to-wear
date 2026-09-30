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
  /**
   * What she would change next time, attached to THIS wearing.
   *
   * Only meaningful with `worn: true` — it is a field on the wear row, not on
   * the outfit, which is the whole reason `wears` exists rather than another
   * column on `outfits`. `notes` above is the outfit's one overwritable note
   * and is a different thing: the second note would destroy the first, and the
   * first is the one that had a date on it.
   *
   * The day is the caller's too, because the server cannot know hers — she may
   * log Saturday's outfit on Sunday morning, and a server-side "today" would
   * file it under the wrong day for anyone west of UTC every evening.
   */
  wearNote: z.string().max(2000).nullish(),
  /**
   * A thumb on this wearing. NOT `rating` above, which is one overwritable
   * integer on the outfit and would destroy the previous answer — the same
   * look is right in September and wrong in December, and both are true.
   */
  wearVerdict: z.enum(["up", "down"]).nullish(),
  wornOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "wornOn is a date, YYYY-MM-DD")
    .optional(),
  /**
   * `true` puts the outfit in the archive, `false` brings it back. Never a
   * delete: wears, notes and counters stay exactly as they are.
   */
  archived: z.boolean().optional(),
});

export const ListOutfitsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).optional(),
  /** `1` lists the archive instead of the outfits in use. */
  archived: z.enum(["0", "1"]).optional(),
});
