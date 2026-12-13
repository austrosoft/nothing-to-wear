import { z } from "zod";
import { ok, fail, handleError } from "@/lib/api";
import { currentAccountId } from "@/lib/accounts";
import { spendToday } from "@/lib/ai/budget";
import { alphaSuggest, restyleLook, slotCloset, swapCandidates } from "@/lib/ai/stylist-alpha";
import {
  NUDGES,
  REASONS,
  WEAR_CHOICES,
} from "@/lib/ai/stylist-alpha-types";
import { recordStylistEvent, StylistSessionSchema } from "@/lib/stylist-events";
import { createOutfit } from "@/lib/outfits/repo";
import { getItem } from "@/lib/items/repo";
import { OUTFIT_SLOTS } from "@/lib/taxonomy";

export const runtime = "nodejs";
export const maxDuration = 120;

const Id = z.string().min(1).max(64);
const Label = z.string().trim().min(1).max(80);
const Memory = z
  .array(
    z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("keep"), value: Id, label: Label }),
      z.object({ kind: z.literal("reject"), value: Id, label: Label }),
      z.object({ kind: z.literal("no_colour"), value: z.string().trim().min(1).max(40), label: Label }),
      z.object({ kind: z.literal("no_category"), value: z.string().trim().min(1).max(40), label: Label }),
      z.object({ kind: z.literal("reason"), value: z.enum(REASONS), label: Label }),
      z.object({ kind: z.literal("nudge"), value: z.enum(NUDGES), label: Label }),
      z.object({ kind: z.literal("note"), value: z.string().trim().min(1).max(200), label: Label }),
      z.object({ kind: z.literal("miss"), value: z.string().trim().min(1).max(800), label: Label }),
    ]),
  )
  .max(40)
  .default([]);
const Wear = z.enum(WEAR_CHOICES).default("any");

const Ask = {
  request: z.string().trim().min(2).max(500),
  wear: Wear,
  memory: Memory,
  shown: z.array(z.string().max(400)).max(60).default([]),
  base: z.array(Id).max(12).optional(),
  /** The whole look being adjusted, rejected pieces included — the anchor
   *  the answer must mostly keep. */
  anchor: z.array(Id).max(12).optional(),
  /** Which board action asked: Adjust this one, or Something new. */
  move: z.enum(["adjust", "new"]).optional(),
  further: z.boolean().default(false),
  session: StylistSessionSchema.optional(),
};

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("spread"), ...Ask }),
  z.object({ action: z.literal("round"), ...Ask }),
  z.object({
    action: z.literal("swaps"),
    wear: Wear,
    memory: Memory,
    // A piece to swap, or (alpha-07) an empty slot to fill.
    itemId: Id.optional(),
    slot: z.enum([...OUTFIT_SLOTS]).optional(),
    look: z.array(Id).max(12),
    limit: z.number().int().min(1).max(40).default(3),
  }),
  z.object({
    action: z.literal("save"),
    name: z.string().trim().min(1).max(120),
    request: z.string().trim().max(500),
    rationale: z.string().trim().max(2000).optional(),
    pieces: z
      .array(z.object({ itemId: Id, slot: z.enum([...OUTFIT_SLOTS]), styleNote: z.string().max(200).nullable().optional() }))
      .min(1)
      .max(12),
    /** How many of the saved pieces were the stylist's, not her swaps. */
    ours: z.number().int().min(0).max(12),
    rounds: z.number().int().min(1).max(200),
    seconds: z.number().int().min(0).max(24 * 3600),
    session: StylistSessionSchema.optional(),
  }),
  z.object({ action: z.literal("swap"), session: StylistSessionSchema.optional() }),
  /* layer-01: she added a piece — write the look's words around HER set. */
  z.object({
    action: z.literal("restyle"),
    request: z.string().trim().min(1).max(500),
    pieces: z
      .array(z.object({ itemId: Id, slot: z.enum([...OUTFIT_SLOTS]) }))
      .min(1)
      .max(12),
    session: StylistSessionSchema.optional(),
  }),
  z.object({
    action: z.literal("closet"),
    wear: Wear,
    memory: Memory,
    itemId: Id.optional(),
    slot: z.enum([...OUTFIT_SLOTS]).optional(),
    look: z.array(Id).max(12),
  }),
  z.object({ action: z.literal("remove"), slot: z.enum([...OUTFIT_SLOTS]), session: StylistSessionSchema.optional() }),
  z.object({
    action: z.literal("delight"),
    what: z.enum(["combination", "forgotten", "today"]),
  }),
]);

/**
 * The stylist's endpoint — every account's since 30 Sep (alpha-13 f). It
 * was 404 for an account whose switch was off; there is no switch now, and
 * the classic `/api/style` it replaced has been deleted.
 *
 * Logs COUNTS only — no garment names, no request text, no notes. Measurement
 * by version is alpha-01 part 2 (`stylist_events`, Builder 2); until that
 * lands these lines are the record.
 */
export async function POST(request: Request) {
  try {
    // Every account's stylist since alpha-13 f — no version gate.
    const body = Body.parse(await request.json());

    if (body.action === "spread" || body.action === "round") {
      const accountId = await currentAccountId();
      await spendToday(accountId, "stylist");
      /*
       * Measured in Builder 2's stylist_events, tagged "alpha" by the client,
       * so /admin compares the two stylists on one table. Counts only.
       */
      const session = body.session ? { ...body.session, version: "alpha" as const } : undefined;
      // "Forget it" is a full restart (alpha-12): a new session, not a round.
      if (body.action === "spread" && (!body.further || body.move === "new")) {
        await recordStylistEvent(accountId, session, "session.start");
      } else {
        await recordStylistEvent(accountId, session, "round.reaction", {
          keep: body.memory.filter((m) => m.kind === "keep").length,
          reject: body.memory.filter((m) => m.kind === "reject").length,
        });
      }
      // alpha-04: "this but slightly different" and "roll the dice" are
      // different signals, so /admin counts them apart. Counts only.
      if (body.move) await recordStylistEvent(accountId, session, `round.${body.move}`);
      const answer = await alphaSuggest({
          kind: body.action,
          request: body.request,
          wear: body.wear,
          memory: body.memory,
          shown: body.shown,
          base: body.base,
          anchor: body.anchor,
          further: body.further,
      });
      await recordStylistEvent(accountId, session, "round.shown", { looks: answer.looks.length });
      return ok(answer);
    }

    if (body.action === "restyle") {
      const accountId = await currentAccountId();
      await spendToday(accountId, "stylist");
      await recordStylistEvent(
        accountId,
        body.session ? { ...body.session, version: "alpha" } : undefined,
        "look.add",
      );
      return ok(await restyleLook(body));
    }

    if (body.action === "closet") {
      return ok(await slotCloset(body));
    }

    if (body.action === "swaps") {
      return ok(await swapCandidates(body));
    }

    if (body.action === "swap") {
      // Counts only: which piece, and for what, stay on the phone.
      await recordStylistEvent(
        await currentAccountId(),
        body.session ? { ...body.session, version: "alpha" } : undefined,
        "look.swap",
      );
      return ok({ recorded: true });
    }

    if (body.action === "remove") {
      // The slot is a taxonomy word, not hers; still only a count in the table.
      await recordStylistEvent(
        await currentAccountId(),
        body.session ? { ...body.session, version: "alpha" } : undefined,
        "look.remove",
      );
      console.warn(`[alpha] remove slot=${body.slot}`);
      return ok({ recorded: true });
    }

    if (body.action === "delight") {
      console.warn(`[alpha] delight what=${body.what}`);
      return ok({ logged: true });
    }

    const resolved = await Promise.all(body.pieces.map(async (p) => ((await getItem(p.itemId)) ? p : null)));
    const pieces = resolved.filter((p) => p !== null);
    if (!pieces.length) return fail("None of those pieces are in your closet any more.", 422);
    const outfit = await createOutfit({
      name: body.name,
      occasion: body.request || null,
      rationale: body.rationale ?? null,
      source: "ai",
      pieces: pieces.map((p) => ({ itemId: p.itemId, slot: p.slot, styleNote: p.styleNote ?? null })),
    });
    await recordStylistEvent(
      await currentAccountId(),
      body.session ? { ...body.session, version: "alpha" } : undefined,
      "look.saved",
      { looks: 1 },
    );
    console.warn(
      `[alpha] saved ours=${Math.min(body.ours, pieces.length)}/${pieces.length} rounds=${body.rounds} secs=${body.seconds}`,
    );
    return ok(outfit, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}
