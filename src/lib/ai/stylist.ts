import type { Item } from "@/lib/items/repo";
import type { WearNote } from "@/lib/outfits/repo";
import type { StyleProfile } from "@/lib/profile";
import type { BoardItem } from "@/lib/render/types";
import {
  CATEGORY_TO_SLOT,
  FORMALITY_LABELS,
  isLayer,
  slotLimit,
  OUTFIT_SLOTS,
  SEASONS,
  warmthForPrompt,
  type Category,
  type OutfitSlot,
  type Season,
} from "@/lib/taxonomy";

/**
 * The stylist's shared half: the catalogue line, candidate selection, the
 * profile and wear-note blocks, and validation of whatever the model proposes.
 * The stylist itself — prompt, schema and call — is `stylist-alpha.ts`, which
 * imports everything here. This file holds no prompt and makes no call.
 */

/**
 * The stylist's model, deliberately NOT `CLOTHER_MODEL`.
 *
 * That variable is the default for photo tagging, and if the stylist hung off
 * it the two would move together the next time someone set it to save money on
 * bulk labelling — quietly changing the stylist's answers as a side-effect.
 *
 * Sonnet rather than Opus: at low effort Opus is the same few seconds for 2.5x
 * the cost and developed a tic, prefixing every name "Easy".
 *
 * Haiku is faster again and half the price, and it was rejected on the strength
 * of flat outfit names — a benchmark since found to have measured the SCHEMA
 * rather than the model, because every config in it used the weak `name`
 * description that has since been fixed (see the `name` field in stylist-alpha.ts). That reason
 * no longer stands on its own, so Haiku is unevaluated rather than ruled out:
 * rationale quality is the untested half, and Sonnet holds the slot until
 * somebody measures it with the current schema.
 */
export const QUICK_MODEL = "claude-sonnet-5-6";

/** How many garments we are willing to put in front of the model at once. */
export const CATALOGUE_LIMIT = 120;

/**
 * Descriptions are budgeted ACROSS the catalogue, not per garment.
 *
 * This was a flat 260 characters per item, and at a full catalogue that is
 * right. At seven garments it was the bug: every description was longer than
 * 260, so every line was cut, and the blazer's "lifts plain jeans and a white
 * tee AS EASILY AS IT SHARPENS a slip dress or tailored trousers" reached the
 * model as "so it lifts plain j". The clip had amputated a two-sided sentence
 * and left only the side recommending it with jeans — then the stylist put the
 * blazer with jeans in every look and it read as the model being lazy.
 *
 * The ceiling does not move: 120 lines x 260 was ~31k characters and the budget
 * is 30k, so at a full catalogue the allowance floors out at the old value and
 * nothing changes. A small closet simply stops being charged for a crowd that
 * is not there.
 */
const DESCRIPTION_BUDGET_CHARS = 30_000;

/** Never squeeze a description below what a full catalogue would have given it. */
const MIN_DESCRIPTION_CHARS = 260;

export function descriptionAllowance(catalogueSize: number) {
  if (catalogueSize <= 0) return MIN_DESCRIPTION_CHARS;
  return Math.max(
    MIN_DESCRIPTION_CHARS,
    Math.floor(DESCRIPTION_BUDGET_CHARS / catalogueSize),
  );
}

/** Head to toe with jewellery and a bag is about eight. Twelve is a runaway. */
const MAX_PIECES = 12;

/**
 * How many recent wear notes the stylist is shown.
 *
 * A WINDOW, AND THE NUMBER IS THE SAFETY VALVE. "The jumper was too warm" fed
 * back forever quietly retires the jumper, and nobody would ever find out why —
 * the closet would just stop offering it. Ten notes is roughly the last month
 * of an actively logged wardrobe, so a note ages out on its own, and when the
 * stylist does something inexplicable this is the one number to look at.
 *
 * It is also a cost ceiling: the notes sit after the cache breakpoint with the
 * catalogue, so they are paid for in full on every call.
 */
export const WEAR_NOTE_WINDOW = 10;

/* ------------------------------------------------------------------ *
 * Structured result
 * ------------------------------------------------------------------ */

/** What a proposal looks like before validation — the shape the model returns. */
export interface StylistSuggestion {
  shortfall?: string | null;
  outfits: {
    name: string;
    rationale: string;
    pieces: { itemId: string; slot: string; styleNote: string | null }[];
  }[];
}

/**
 * A piece after validation, carrying just enough of the item to draw it.
 * Structurally a `BoardItem`, so the UI can hand it straight to a board.
 */
/**
 * Exactly what the board renders, so a proposal can be handed straight to
 * `OutfitBoard` without a translation step.
 */
export type StylistPiece = BoardItem;

export interface StylistOutfit {
  name: string;
  rationale: string;
  pieces: StylistPiece[];
}

/* ------------------------------------------------------------------ *
 * Candidate retrieval
 * ------------------------------------------------------------------ */

interface RequestHints {
  seasons: Season[];
  formality: number | null;
  warmth: number | null;
}

/**
 * Words that point at part of the taxonomy. The taxonomy's own vocabulary is
 * matched first (see `deriveHints`); this table only adds the human synonyms
 * people actually type — "freezing", "job interview", "brunch".
 */
const SEASON_WORDS: Record<Season, string[]> = {
  spring: ["spring"],
  summer: ["summer", "hot", "heat", "heatwave", "beach", "sunny", "sweltering"],
  fall: ["fall", "autumn", "autumnal"],
  winter: ["winter", "cold", "freezing", "snow", "chilly", "frosty", "icy"],
};

const FORMALITY_WORDS: Record<number, string[]> = {
  1: ["lounge", "loungewear", "pyjama", "pajama", "sofa", "duvet", "hungover"],
  2: [
    "casual",
    "errand",
    "errands",
    "weekend",
    "relaxed",
    "chill",
    "coffee",
    "walk",
    "school run",
  ],
  3: [
    "smart casual",
    "dinner",
    "date",
    "drinks",
    "brunch",
    "party",
    "birthday",
    "cute",
    "pretty",
  ],
  4: [
    "work",
    "office",
    "business",
    "interview",
    "meeting",
    "presentation",
    "dressy",
    "smart",
  ],
  5: ["formal", "black tie", "gala", "wedding", "ceremony", "opera", "funeral"],
};

/** Only the two ends — "it's cold" and "it's boiling" are the useful signals. */
const WARMTH_WORDS: Record<number, string[]> = {
  1: ["hot", "heatwave", "sweltering", "boiling", "beach"],
  4: ["cold", "chilly", "freezing", "snow", "icy", "windy", "rain", "rainy"],
};

function matches(haystack: string, words: string[]) {
  return words.some((word) => haystack.includes(word));
}

/**
 * Reads season/formality/warmth intent out of the user's own words. These are
 * *weights*, never filters — see `selectCandidates` for why.
 */
export function deriveHints(request: string): RequestHints {
  const text = ` ${request.toLowerCase()} `;

  const seasons = SEASONS.filter(
    (season) => text.includes(season) || matches(text, SEASON_WORDS[season]),
  );

  let formality: number | null = null;
  for (const [level, label] of Object.entries(FORMALITY_LABELS)) {
    const n = Number(level);
    if (
      text.includes(label.toLowerCase()) ||
      matches(text, FORMALITY_WORDS[n] ?? [])
    ) {
      // Later (dressier) matches win: "casual dinner at a formal venue" is formal.
      formality = formality === null ? n : Math.max(formality, n);
    }
  }

  let warmth: number | null = null;
  for (const [level, words] of Object.entries(WARMTH_WORDS)) {
    if (matches(text, words)) warmth = Number(level);
  }

  return { seasons, formality, warmth };
}

function relevance(item: Item, hints: RequestHints): number {
  let score = 0;

  if (hints.seasons.length && item.seasons.length) {
    score += item.seasons.some((s) => hints.seasons.includes(s)) ? 2 : -1;
  }

  if (hints.formality !== null) {
    const distance = Math.abs(item.formality - hints.formality);
    score +=
      distance === 0 ? 2 : distance === 1 ? 1 : distance === 2 ? -0.5 : -2;
  }

  if (hints.warmth !== null) {
    const distance = Math.abs(item.warmth - hints.warmth);
    score += distance <= 1 ? 1 : distance >= 3 ? -1.5 : 0;
  }

  // A piece the vision pass described well is a piece the stylist can reason
  // about; an unlabelled one is close to a blank line in the catalogue.
  if (item.styleDescription) score += 0.5;

  return score;
}

/**
 * Chooses which garments go in front of the model.
 *
 * The tradeoff, stated plainly: a hard pre-filter (only winter items, only
 * formality 4-5) is the obvious way to keep the prompt small, and it is also
 * the way to guarantee a boring answer — the unexpected pairing is usually the
 * good one, and a filter deletes exactly those. So nothing here excludes on
 * attributes. Three mechanisms share a fixed budget instead:
 *
 * 1. **Weighting.** Season/formality/warmth intent read out of the request
 *    ranks items; it never removes them.
 * 2. **Slot quotas.** Filling by score alone hands the model 120 tops and no
 *    shoes, so the budget is filled round-robin across outfit slots. Every
 *    slot the closet can fill is represented before any slot gets seconds.
 * 3. **A wildcard reserve.** A quarter of the budget is spent on an evenly
 *    spaced cross-section of everything the ranking rejected, so the summer
 *    slip dress still reaches a winter request and can be layered.
 *
 * Only two things are genuinely excluded: items that aren't `owned` (filtered
 * in the query — you can't wear a wishlist), and categories with no outfit
 * slot (underwear).
 */
export function selectCandidates(
  items: Item[],
  hints: RequestHints,
  limit = CATALOGUE_LIMIT,
): Item[] {
  const wearable = items.filter(
    (item) => CATEGORY_TO_SLOT[item.category as Category],
  );
  if (wearable.length <= limit) return wearable;

  const scored = new Map<string, number>(
    wearable.map((item) => [item.id, relevance(item, hints)]),
  );

  const bySlot = new Map<OutfitSlot, Item[]>();
  for (const item of wearable) {
    const slot = CATEGORY_TO_SLOT[item.category as Category];
    if (!slot) continue;
    const bucket = bySlot.get(slot) ?? [];
    bucket.push(item);
    bySlot.set(slot, bucket);
  }
  for (const bucket of bySlot.values()) {
    bucket.sort((a, b) => (scored.get(b.id) ?? 0) - (scored.get(a.id) ?? 0));
  }

  const rankedBudget = Math.floor(limit * 0.75);
  const chosen: Item[] = [];
  const taken = new Set<string>();

  // Round-robin: slot by slot, best first, until the ranked budget is spent.
  const queues = OUTFIT_SLOTS.map((slot) => bySlot.get(slot) ?? []).filter(
    (q) => q.length,
  );
  for (let depth = 0; chosen.length < rankedBudget; depth++) {
    const before = chosen.length;
    for (const queue of queues) {
      if (chosen.length >= rankedBudget) break;
      const item = queue[depth];
      if (!item) continue;
      chosen.push(item);
      taken.add(item.id);
    }
    if (chosen.length === before) break; // every queue exhausted
  }

  // Wildcards: an evenly spaced walk through what the ranking passed over,
  // in catalogue order, so the sample is a cross-section rather than the tail.
  const leftovers = wearable.filter((item) => !taken.has(item.id));
  const room = limit - chosen.length;
  if (room > 0 && leftovers.length) {
    const stride = Math.max(1, Math.floor(leftovers.length / room));
    for (
      let i = 0;
      i < leftovers.length && chosen.length < limit;
      i += stride
    ) {
      chosen.push(leftovers[i]);
      taken.add(leftovers[i].id);
    }
  }

  return chosen;
}

/* ------------------------------------------------------------------ *
 * Serialisation
 * ------------------------------------------------------------------ */

/**
 * Cut at a sentence end when there is one to cut at, and never mid-word.
 *
 * Half a sentence can say the opposite of the whole sentence — "works with
 * jeans as easily as it sharpens tailored trousers" becomes a recommendation
 * for jeans if you cut it in the middle. Losing a whole sentence loses advice;
 * losing half of one invents it.
 */
function clip(text: string, max: number) {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;

  const head = flat.slice(0, max);
  const sentence = Math.max(
    head.lastIndexOf(". "),
    head.lastIndexOf("! "),
    head.lastIndexOf("? "),
  );
  // Only if it leaves most of the allowance used — one sentence out of four is
  // worse than a clean word break near the limit.
  if (sentence >= max * 0.6) return flat.slice(0, sentence + 1);

  const word = head.lastIndexOf(" ");
  return `${flat.slice(0, word > 0 ? word : max - 1).trimEnd()}…`;
}

/**
 * One garment, one line. No images: this is a reasoning task over the
 * catalogue, and a hundred photos would cost more than the whole closet is
 * worth to describe in words.
 */
export function serialiseItem(item: Item, descriptionChars: number): string {
  const colors = item.colors.map((c) => c.name).join("/") || "unspecified";
  const seasons = item.seasons.length ? item.seasons.join("/") : "any";
  return [
    item.id,
    item.name,
    // "top, layer" for a cardigan: the category is still the truth, and this is
    // what tells the model it can go over a dress (layer-02).
    isLayer(item) ? `${item.category}, layer` : item.category,
    /*
     * FIT, WHICH THE MODEL WROTE AND THEN COULD NOT SEE.
     *
     * `items.fit` is filled by the vision pass on every photo and carried
     * through the repo, and this line — the only thing the stylist reads
     * about a garment — never included it. So the app asked a model to judge
     * silhouette, stored the answer, and then assembled outfits blind to it.
     *
     * That is the `style_for` trap one row over: a field that influences
     * nothing is worse than no field, because everybody assumes it works.
     * Silhouette is also the half of "does this go together" that colour and
     * formality cannot carry — oversized over relaxed is a different outfit
     * from slim over slim in the same colours at the same formality.
     *
     * Next to the category, because the two are one fact about shape. Labelled
     * rather than positional, matching `f2`/`w3`, and "unstated" rather than a
     * guess: most garments predate the field, and inventing "regular" for them
     * would be the model reading our default back as her wardrobe.
     */
    `fit ${item.fit ?? "unstated"}`,
    colors,
    `f${item.formality} ${FORMALITY_LABELS[item.formality]?.toLowerCase() ?? "?"}`,
    `w${item.warmth} ${warmthForPrompt(item.warmth)}`,
    seasons,
    item.styleDescription
      ? clip(item.styleDescription, descriptionChars)
      : "no description",
    /*
     * HER NOTE, AND ONLY WHEN THERE IS ONE. item-notes-01: "this is a very
     * expensive piece only for unique cases". `items.notes` is never written
     * by a model, so everything in it is hers, and it is labelled as hers so
     * the prompt rule that ranks it above our description has something to
     * point at. Quoted with JSON.stringify so a quote she typed cannot end
     * the field early. Clipped by the same allowance as the description:
     * a sentence boundary, never half a sentence.
     *
     * An empty note adds NOTHING, not an empty label. A garment without one
     * reads exactly as it did before this field reached the model.
     */
    ...(item.notes?.trim() ? [`her note: ${JSON.stringify(clip(item.notes, descriptionChars))}`] : []),
  ].join(" | ");
}

/**
 * The person, in three parts that must not run together.
 *
 * TWO BLOCKS WITH DIFFERENT LANGUAGE, and that separation is the feature. The
 * steer and the constraints are different kinds of instruction — "about me is
 * more of a suggestion, where things I don't like, the model should take into
 * deep consideration" — and a single paragraph holding both quietly demotes
 * the hard rules to preferences. The prompt body says what each heading means;
 * this just keeps them apart.
 *
 * Each part is omitted when empty, so an account that has answered nothing
 * sends the prompt it sent before this existed.
 *
 * THE RULES ARE ABOUT COMBINATIONS, AND THERE IS NOTHING TO FILTER. An earlier
 * design had item-level bans enforced in code — drop the garment before the
 * model sees it — and Dominik overruled it: "if someone has something in their
 * closet they hate, then my question is, why did you upload it? Go delete it.
 * I think rules, though, should live in the prompt... if you say, I don't like
 * blazers with black jeans, that should be a rule that you can put in."
 *
 * He is right, and the reason is worth keeping: a filter would solve a problem
 * that should not exist, letting a wrong closet persist while growing a second
 * parallel way of saying "not this" — two sources of truth for one fact. Delete
 * already works and already means delete. So "no blazer with black jeans" and
 * "green and blue never together" have exactly one home, which is here, and a
 * rule naming a single garment is answered by deleting the garment.
 */
export function serialiseProfile(profile: StyleProfile): string {
  const parts: string[] = [];

  if (profile.styleFor) {
    parts.push(
      profile.styleFor === "men"
        ? "You are dressing a man, in menswear."
        : "You are dressing a woman, in womenswear.",
    );
  }

  if (profile.aboutMe) parts.push(`Steer towards: ${profile.aboutMe}`);

  if (profile.dislikes.length) {
    parts.push(
      `Never do these. These are not preferences:\n${profile.dislikes
        .map((d) => `- ${d.text}`)
        .join("\n")}`,
    );
  }

  return parts.length ? `${parts.join("\n\n")}\n\n` : "";
}

/**
 * The wear notes, or nothing at all.
 *
 * Returns "" when there are none, so a closet that has never been logged — and
 * an account with the setting off — sends exactly the prompt it sent before
 * this feature existed. An empty "Recent wear notes:" heading is worse than
 * absence: it invites the model to explain the silence.
 *
 * Dated, because "too warm" in March and "too warm" in August are different
 * sentences, and named by outfit so a note has something to be about.
 *
 * A row may carry a thumb, a sentence, or both — the thumb is the one that
 * actually arrives most days, so a line built only from notes would throw away
 * most of the feedback.
 */
export function serialiseWearNotes(notes: WearNote[]): string {
  if (!notes.length) return "";
  const lines = notes
    .map((n) => {
      // Words, not symbols. "up"/"down" is the column; a model reads "liked it"
      // without being told what the column means, and the line still has to
      // make sense when the thumb is the ONLY thing on it.
      const verdict =
        n.verdict === "up"
          ? "liked it"
          : n.verdict === "down"
            ? "did not like it"
            : null;
      return [n.wornOn, n.outfitName, verdict, n.note]
        .filter(Boolean)
        .join(" | ");
    })
    .join("\n");
  return `\n\nWhat they said after wearing things recently (newest first):\n\n${lines}`;
}

/* ------------------------------------------------------------------ *
 * Validation
 * ------------------------------------------------------------------ */

/**
 * Nothing the model returns is trusted. Ids are checked against the catalogue
 * that was actually sent, slots are re-derived from the item's own category,
 * and a look that loses too much to stay wearable is dropped entirely — the
 * database has foreign keys and a (outfit, item) primary key, so a bad id or a
 * repeated garment would otherwise become a 500 at save time.
 */
export function validateOutfits(
  suggestion: StylistSuggestion,
  catalogue: Item[],
  max = 3,
  rules: {
    /**
     * Garments she has ruled out for this request: outside the Work/Non-work
     * filter, or marked "Not this". ONE of these rejects the whole outfit —
     * a work look with a non-work piece in it is wrong, not surprising, and
     * dropping just the piece would hand her a look she did not get to judge.
     */
    forbidden?: Set<string>;
    /** Garments she kept: every look must contain all of them, or it is rejected. */
    required?: string[];
    /**
     * Slots she took OUT of the look (the alpha's "Remove from look"): a
     * proposal with a piece in one is rejected whole, and a removed top or
     * bottom counts as covered — "I don't need pants, I'll put on leggings"
     * must not make every top-only look unwearable.
     */
    removedSlots?: ReadonlySet<OutfitSlot>;
  } = {},
): { outfits: StylistOutfit[]; warnings: string[]; rejected: number } {
  const byId = new Map(catalogue.map((item) => [item.id, item]));
  const warnings: string[] = [];
  const outfits: StylistOutfit[] = [];
  let rejected = 0;

  for (const proposal of suggestion.outfits.slice(0, max)) {
    if (rules.forbidden && proposal.pieces.some((p) => rules.forbidden!.has(p.itemId))) {
      rejected += 1;
      continue;
    }
    if (
      rules.required?.length &&
      !rules.required.every((id) => proposal.pieces.some((p) => p.itemId === id))
    ) {
      rejected += 1;
      continue;
    }
    if (
      rules.removedSlots?.size &&
      proposal.pieces.some((p) => {
        const item = byId.get(p.itemId);
        const slot = item ? CATEGORY_TO_SLOT[item.category as Category] : null;
        return slot !== null && rules.removedSlots!.has(slot) && !rules.required?.includes(p.itemId);
      })
    ) {
      rejected += 1;
      continue;
    }
    const pieces: StylistPiece[] = [];
    const usedItems = new Set<string>();
    const slotCount = new Map<OutfitSlot, number>();

    for (const piece of proposal.pieces.slice(0, MAX_PIECES)) {
      const item = byId.get(piece.itemId);
      if (!item) {
        warnings.push(
          `"${proposal.name}": dropped a piece the closet doesn't contain (${piece.itemId}).`,
        );
        continue;
      }
      if (usedItems.has(item.id)) {
        warnings.push(
          `"${proposal.name}": ${item.name} was used twice; kept it once.`,
        );
        continue;
      }

      const slot = CATEGORY_TO_SLOT[item.category as Category];
      if (!slot) {
        warnings.push(
          `"${proposal.name}": ${item.name} can't be part of an outfit.`,
        );
        continue;
      }
      if ((slotCount.get(slot) ?? 0) >= slotLimit(slot)) {
        warnings.push(
          `"${proposal.name}": dropped one ${slot} too many (${item.name}).`,
        );
        continue;
      }

      usedItems.add(item.id);
      slotCount.set(slot, (slotCount.get(slot) ?? 0) + 1);
      pieces.push({
        itemId: item.id,
        imageId: item.primaryImageId ?? item.imageIds[0] ?? null,
        slot,
        layer: isLayer(item),
        name: item.name,
        styleNote: piece.styleNote?.trim() || null,
      });
    }

    const covered = (slot: OutfitSlot) => slotCount.has(slot) || Boolean(rules.removedSlots?.has(slot));
    const wearable =
      slotCount.has("dress") ||
      (slotCount.size > 0 && covered("top") && covered("bottom"));
    if (!wearable) {
      /*
       * Names the gap, not the discarded proposal.
       *
       * This said: Dropped "The Only Card On The Table" — what survived wasn't
       * a complete outfit. That is the model's internal working shown to
       * someone who never asked for it, and it reads like a malfunction. It
       * appears exactly when a closet is half catalogued, which is everyone's
       * first day.
       *
       * What the person can act on is that there is nothing here to wear yet.
       */
      warnings.push(
        "Not enough in the closet yet to finish that one — add a few more pieces.",
      );
      continue;
    }

    // Head to toe, so the board and the list read in the same order.
    pieces.sort(
      (a, b) => OUTFIT_SLOTS.indexOf(a.slot) - OUTFIT_SLOTS.indexOf(b.slot),
    );

    outfits.push({
      name: proposal.name,
      rationale: proposal.rationale,
      pieces,
    });
  }

  return { outfits, warnings, rejected };
}
