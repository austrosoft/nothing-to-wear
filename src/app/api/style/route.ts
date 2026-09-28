import { z } from "zod";
import { handleError, ok, fail } from "@/lib/api";
import { currentAccountId } from "@/lib/accounts";
import { spendModelCall } from "@/lib/ai/budget";
import { suggestOutfits } from "@/lib/ai/stylist";
import { STYLIST_DEPTHS, DEFAULT_DEPTH } from "@/lib/ai/depths";
import { createOutfit } from "@/lib/outfits/repo";
import { getItem } from "@/lib/items/repo";
import { OUTFIT_SLOTS, WEAR_FILTERS } from "@/lib/taxonomy";
import { recordStylistEvent, StylistSessionSchema } from "@/lib/stylist-events";

export const runtime = "nodejs";
// Reasoning over a whole closet takes longer than a vision pass on one photo.
export const maxDuration = 180;

const SuggestSchema = z.object({
  action: z.literal("suggest"),
  request: z.string().trim().min(2).max(500),
  /*
   * Defaulted rather than required, and defaulted to the FAST one: a client
   * that forgets to say gets the three-second answer, not a twenty-second bill.
   */
  depth: z.enum(STYLIST_DEPTHS).default(DEFAULT_DEPTH),
  /**
   * Ignore past wear feedback for this one request — "surprise me".
   *
   * Defaults to false, so the normal path is the one that learns. It is not
   * the account setting and must never write one: wanting something different
   * this morning is not a preference change, and a toggle she has to remember
   * to put back is a toggle that stays wrong.
   */
  fresh: z.boolean().default(false),
  /**
   * Combinations already shown for this brief, so the next answer is a
   * different one. Capped: the client keeps these in memory for the session
   * and a closet cannot produce hundreds of distinct wearable sets anyway.
   */
  exclude: z.array(z.string().max(400)).max(40).default([]),
  /** Any / Work / Non-work — a hard filter she states. See `suggestOutfits`. */
  wear: z.enum(WEAR_FILTERS).default("any"),
  /**
   * Her verdict on the looks already shown for this brief, accumulated by the
   * screen over every rerun: kept pieces must appear, rejected ones never do.
   */
  keep: z.array(z.string().min(1).max(40)).max(12).default([]),
  reject: z.array(z.string().min(1).max(40)).max(200).default([]),
  note: z.string().trim().max(500).optional(),
  /** Measurement only — see lib/stylist-events.ts. Optional: old screens omit it. */
  session: StylistSessionSchema.optional(),
});

const SaveSchema = z.object({
  action: z.literal("save"),
  name: z.string().trim().min(1).max(120),
  /** The vibe this was built for — stored so the outfit remembers its brief. */
  occasion: z.string().trim().max(500).optional(),
  rationale: z.string().trim().max(2000).optional(),
  pieces: z
    .array(
      z.object({
        itemId: z.string().min(1),
        slot: z.enum([...OUTFIT_SLOTS]),
        styleNote: z.string().trim().max(200).nullable().optional(),
      }),
    )
    .min(1)
    .max(12),
  session: StylistSessionSchema.optional(),
});

const BodySchema = z.discriminatedUnion("action", [SuggestSchema, SaveSchema]);

/**
 * The stylist endpoint. `suggest` proposes outfits without persisting
 * anything; `save` writes one of them to the outfits table.
 *
 * Suggestions are deliberately not stored — most of them are looked at once,
 * and a closet full of unreviewed AI guesses is worse than none.
 */
export async function POST(request: Request) {
  try {
    const body = BodySchema.parse(await request.json());

    if (body.action === "suggest") {
      // Only `suggest` spends anything. Saving a look the model already wrote
      // is a database insert, and charging it would bill her for keeping the
      // answer she asked for.
      const accountId = await currentAccountId();
      spendModelCall(accountId, "stylist");
      /*
       * Counts and times, never the request text or her note — see
       * lib/stylist-events.ts. A reaction is a rerun carrying her verdict.
       */
      if (body.session?.round === 1) {
        await recordStylistEvent(accountId, body.session, "session.start");
      }
      if (body.keep.length || body.reject.length || body.note) {
        await recordStylistEvent(accountId, body.session, "round.reaction", {
          keep: body.keep.length,
          reject: body.reject.length,
        });
      }
      const result = await suggestOutfits(body.request, {
          depth: body.depth,
          fresh: body.fresh,
          exclude: body.exclude,
          wear: body.wear,
          keep: body.keep,
          reject: body.reject,
          note: body.note,
      });
      await recordStylistEvent(accountId, body.session, "round.shown", {
        looks: result.outfits.length,
      });
      return ok(result);
    }

    // Re-check the ids here too: the client is round-tripping them, and
    // outfit_items has a foreign key that would turn a stale id into a 500.
    const resolved = await Promise.all(
      body.pieces.map(async (piece) =>
        (await getItem(piece.itemId)) ? piece : null,
      ),
    );
    const pieces = resolved.filter((piece) => piece !== null);
    if (!pieces.length) {
      return fail("None of those pieces are in your closet any more.", 422);
    }

    const outfit = await createOutfit({
      name: body.name,
      occasion: body.occasion ?? null,
      rationale: body.rationale ?? null,
      source: "ai",
      pieces: pieces.map((piece) => ({
        itemId: piece.itemId,
        slot: piece.slot,
        styleNote: piece.styleNote ?? null,
      })),
    });

    await recordStylistEvent(await currentAccountId(), body.session, "look.saved", {
      looks: 1,
    });
    return ok(outfit, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}
