/**
 * Re-describing an outfit whose pieces she changed (outfit-edit-01). SERVER
 * ONLY — the database and the SDK.
 *
 * Dominik, 9 Oct: a stylist look she edits keeps its "Why this works", and
 * that sentence was written about different clothes. A description of a
 * blazer on a look without a blazer is not stale, it is WRONG — so after a
 * piece edit commits, this asks for a new one, and if it cannot get one the
 * old one is CLEARED rather than left standing.
 *
 * The rules that make it safe:
 *   - THE MODEL IS HANDED THE NEW PIECES ONLY. It never learns what was
 *     removed, so it cannot write "instead of the blazer" — the shortfall
 *     lesson (CLAUDE.md) was that describing a gap invites naming the other
 *     side of it, and the cheapest fix is a prompt that has no gap in it.
 *   - The request she typed ("You asked") is kept as it is, and given as
 *     context: the look is still an answer to it.
 *   - Same fields, same descriptions as the stylist (`NAME_DESCRIPTION`,
 *     `WHY_DESCRIPTION` are imported, not copied), same model and effort.
 *   - The name is replaced ONLY when the model wrote it (`name_by = 'ai'`).
 *     Hers, or unknown, is kept.
 *   - Never blocks the save: it runs after the edit has committed, and every
 *     failure ends in "cleared", logged.
 */
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { getClient, isAIConfigured } from "./client";
import { metered } from "./usage";
import { withinBudgetToday } from "./budget";
import { descriptionAllowance, QUICK_MODEL, serialiseItem } from "./stylist";
import { NAME_DESCRIPTION, WHY_DESCRIPTION } from "./stylist-alpha";
import { styleProfile } from "@/lib/profile";
import { currentAccountId } from "@/lib/accounts";
import { getOutfit, updateOutfit, type Outfit } from "@/lib/outfits/repo";

const EFFORT = "low" as const;
/** Two short fields. The stylist's round of ONE look is 2000; this is less. */
const MAX_TOKENS = 600;

const Answer = z.object({
  name: z.string().describe(NAME_DESCRIPTION),
  why: z.string().describe(WHY_DESCRIPTION),
});

const SYSTEM =
  "You are a personal stylist describing ONE outfit made only from the garments listed. " +
  "Write about these pieces and nothing else: never mention, compare with or allude to any garment " +
  "that is not in the list. Each garment line reads: id | name | category | fit | colours | " +
  "formality | warmth | seasons | description, and sometimes the owner's own note.";

/** The prompt, exported so the test can assert what the model is handed. */
export function redescribePrompt(outfit: Outfit, styleFor: "men" | "women" | null): string {
  const chars = descriptionAllowance(outfit.pieces.length);
  const lines = outfit.pieces.map((p) => `${serialiseItem(p.item, chars)} | worn as ${p.slot}`);
  return [
    styleFor === "men"
      ? "You are dressing a man, in menswear."
      : styleFor === "women"
        ? "You are dressing a woman, in womenswear."
        : null,
    outfit.occasion ? `They asked for: ${outfit.occasion}` : null,
    `The outfit:\n${lines.join("\n")}`,
    "Name this outfit and say, in one sentence, why it works.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export type RedescribeResult = "refreshed" | "cleared";

/**
 * Writes a fresh rationale (and, when the model owns it, a fresh name) for an
 * outfit that already has one, or clears it. Never throws.
 */
export async function refreshOutfitDescription(id: string): Promise<RedescribeResult> {
  const clear = async (why: string) => {
    console.warn(`[outfit] redescribe cleared outfit=${id} reason=${why}`);
    try {
      await updateOutfit(id, { rationale: null });
    } catch (err) {
      console.warn(`[outfit] could not clear rationale outfit=${id}:`, err instanceof Error ? err.message : err);
    }
    return "cleared" as const;
  };

  try {
    const outfit = await getOutfit(id);
    if (!outfit) return "cleared";
    if (!outfit.pieces.length) return clear("no-pieces");
    if (!isAIConfigured()) return clear("no-key");

    const accountId = await currentAccountId();
    // The stylist's budget: this is a stylist call, made by her tapping Save.
    if (!(await withinBudgetToday(accountId, "stylist"))) return clear("budget");

    const { styleFor } = await styleProfile();
    const client = getClient();
    const response = await metered(accountId, "outfit_redescribe", QUICK_MODEL, () =>
      client.messages.parse(
        {
          model: QUICK_MODEL,
          max_tokens: MAX_TOKENS,
          system: SYSTEM,
          output_config: { effort: EFFORT, format: zodOutputFormat(Answer) },
          messages: [{ role: "user", content: [{ type: "text", text: redescribePrompt(outfit, styleFor) }] }],
        },
        { timeout: 20_000, maxRetries: 1 },
      ),
    );
    const parsed = response.parsed_output;
    const why = parsed?.why?.trim();
    if (!why) return clear("empty");

    const name = parsed?.name?.trim().slice(0, 120);
    await updateOutfit(id, {
      rationale: why.slice(0, 2000),
      // Only a name the model wrote is the model's to rewrite.
      ...(outfit.nameBy === "ai" && name ? { name } : {}),
    });
    console.warn(`[outfit] redescribe refreshed outfit=${id} renamed=${outfit.nameBy === "ai" && Boolean(name)}`);
    return "refreshed";
  } catch (err) {
    return clear(err instanceof Error ? err.name || "error" : "error");
  }
}
