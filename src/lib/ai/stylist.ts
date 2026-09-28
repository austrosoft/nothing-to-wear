import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { getClient, MODEL } from "./client";
import { DEFAULT_DEPTH, DEPTH_FACTS, type StylistDepth } from "./depths";
import { listItems, type Item } from "@/lib/items/repo";
import { recentWearNotes, type WearNote } from "@/lib/outfits/repo";
import { wearNotesEnabled } from "@/lib/accounts";
import { styleProfile, type StyleProfile } from "@/lib/profile";
import type { BoardItem } from "@/lib/render/types";
import {
  CATEGORIES,
  CATEGORY_TO_SLOT,
  FORMALITY_LABELS,
  MULTI_SLOTS,
  OUTFIT_SLOTS,
  SEASONS,
  warmthForPrompt,
  wearTypesFor,
  WEAR_TYPE_LABELS,
  type Category,
  type OutfitSlot,
  type Season,
  type WearFilter,
  type WearType,
} from "@/lib/taxonomy";

/**
 * The quick path's model, deliberately NOT `CLOTHER_MODEL`.
 *
 * That variable is the default for photo tagging and for the deep stylist, and
 * if quick hung off it the two would move together the next time someone set it
 * to save money on bulk labelling — quietly making the fast answer slower or
 * the slow answer worse.
 *
 * Sonnet rather than Opus: at low effort Opus is the same few seconds for 2.5x
 * the cost and developed a tic, prefixing every name "Easy".
 *
 * Haiku is faster again and half the price, and it was rejected on the strength
 * of flat outfit names — a benchmark since found to have measured the SCHEMA
 * rather than the model, because every config in it used the weak `name`
 * description that has since been fixed (see `suggestionSchema`). That reason
 * no longer stands on its own, so Haiku is unevaluated rather than ruled out:
 * rationale quality is the untested half, and Sonnet holds the slot until
 * somebody measures it with the current schema.
 */
const QUICK_MODEL = "claude-sonnet-5";

/**
 * What each depth actually asks for.
 *
 * THE MODEL IS NOT THE LEVER; THE ASK IS. Opus at high effort writing three
 * outfits is 18.9s. The same model at low effort writing ONE is 3.1s — output
 * tokens went 1360 to 190 and took the wait with them. So quick is not "deep on
 * a cheaper model", it is a different question, and the two knobs that matter
 * are the number of outfits and the effort.
 *
 * Keyed by the union in `depths.ts`, so a new row there — "think harder",
 * "five options" — fails the build until it is answered here.
 */
const DEPTH_CONFIG: Record<
  StylistDepth,
  { model: string; effort: "low" | "high"; maxTokens: number }
> = {
  // 2000 is generous for one outfit and a sentence; it exists to stop a runaway
  // rather than to shape the answer.
  quick: { model: QUICK_MODEL, effort: "low", maxTokens: 2000 },
  // Room for three outfits plus the reasoning that gets there.
  deep: { model: MODEL, effort: "high", maxTokens: 16000 },
};

/**
 * Extra calls a "try another" may cost before giving up.
 *
 * Two, because quick is a four-second Sonnet call and this is meant to be the
 * cheap move — "try again, try again, before I go to the more advanced one".
 * A closet that cannot produce something new in three asks has genuinely run
 * out, and saying so beats spending more.
 */
const EXCLUDE_RETRIES = 2;

/** How many garments we are willing to put in front of the model at once. */
export const CATALOGUE_LIMIT = 120;

/** Longest closet we will pull out of the database before narrowing. */
const CLOSET_SCAN_LIMIT = 2000;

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

function descriptionAllowance(catalogueSize: number) {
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
const WEAR_NOTE_WINDOW = 10;

/* ------------------------------------------------------------------ *
 * Structured result
 * ------------------------------------------------------------------ */

const ProposedPieceSchema = z.object({
  itemId: z
    .string()
    .describe("The id of a garment, copied exactly from the catalogue."),
  slot: z
    .enum([...OUTFIT_SLOTS])
    .describe(
      "Where this piece sits in the look. Must match the garment's category.",
    ),
  styleNote: z
    .string()
    .nullable()
    .describe(
      "Optional short instruction for wearing it — 'sleeves rolled', 'tucked in', " +
        "'worn open'. Null when the piece needs no styling note.",
    ),
});

/**
 * The schema, built per depth.
 *
 * A FACTORY RATHER THAN A CONSTANT, because the two things that make the quick
 * path quick are both in here: how many outfits, and how long the rationale is.
 * Those are the biggest output-token lines after the pieces themselves, and
 * output tokens are the whole latency story — 1360 down to 190 is 18.9s down to
 * 3.1s on the same model.
 *
 * Both depths return the same SHAPE, an object with an `outfits` array, so
 * validation and the UI have one thing to understand. Only the sizes differ.
 */
function suggestionSchema(depth: StylistDepth) {
  const one = DEPTH_FACTS[depth].outfits === 1;

  const outfit = z.object({
    /*
     * THE NAME NEEDS ITS OWN INSTRUCTION, and this is where the quick path's
     * names were being lost.
     *
     * "Short evocative name, max 5 words" was the whole description in both
     * depths, and the quick prompt tells the model to spend no effort weighing
     * anything — so it spent none here either and shipped "Wrap Dress Cute Day"
     * and "Easy Elegance" while deep wrote "Olive Silk, Dark Leather". Nothing
     * had told it a name was worth doing well.
     *
     * Benchmarked by the brainstorm session at one outfit on Sonnet, three
     * prompts by three repeats: raising the effort from low to medium did not
     * fix it, and this description did, at no cost in latency. So the lever is
     * the ask, again — and the bad examples below are real shipped output,
     * which is why they land on the actual failure rather than a hypothetical.
     *
     * Both depths carry it. Deep's names were already this shape, and one
     * description is one thing to keep right.
     */
    name: z
      .string()
      .describe(
        "Short evocative name for the look, max 5 words. Name it for what the look is " +
          "MADE of — the materials, colours and textures OF THE PIECES IN THIS OUTFIT. " +
          "Never name a garment the look does not contain, and never contradict the " +
          "colour on a garment's catalogue line. Never [garment] + [occasion], and never " +
          'a stock phrase. Good: "Olive Silk, Dark Leather". Bad: "Wrap Dress Dinner", ' +
          '"Easy Elegance", and "Navy Sweatshirt, Grey Denim" on a look holding neither.',
      ),
    pieces: z
      .array(ProposedPieceSchema)
      .describe(
        "The garments that make up the look, head to toe. Either a top and a bottom, " +
          "or a dress, is required; add outerwear, shoes, bag, jewelry and accessories " +
          "when the closet has ones that belong.",
      ),
    rationale: z
      .string()
      .describe(
        one
          ? "ONE short sentence on why this answers the request, addressed to the wearer. " +
              "Not a list of the items."
          : "Two or three sentences on why these pieces answer the request — addressed to " +
              "the wearer, concrete about colour, silhouette and mood. Not a list of the items.",
      ),
  });

  return z.object({
    /*
     * ONE FIELD ABOUT THE CLOSET, NOT ONE PER LOOK.
     *
     * The spec put this on the outfit and also required that an answer with NO
     * outfit still carry it — those cannot both hold, and the second is the one
     * that matters, because "you own nothing appropriate for this" is the whole
     * point. It is also a statement about the closet against the request rather
     * than about a particular look, so three deep outfits would otherwise carry
     * three copies of the same sentence.
     *
     * It replaces the per-outfit `confidence` score, which existed only to draw
     * an 11px "A stretch" chip beside the name. A number nobody sees is a worse
     * answer than a sentence that says what is missing, and two ways of saying
     * "this is not quite right" is one too many.
     *
     * THE DESCRIPTION STOPS IT PIVOTING, and that is what the wording is for.
     * Asked for "seductive" it answered "there's nothing overtly seductive like
     * a slip dress or heels here, so this leans on the blazer's rock-and-roll
     * edge instead" — he is fine with it admitting the closet falls short and
     * objects to it then answering a different request. Two prompt rules did
     * nothing; naming the gap and STOPPING, in this field's own description,
     * took "instead" from 3/8 to 0/8.
     *
     * A warning that came with that measurement: adding a matching description
     * to `rationale`, telling it to stay in the request's words, made the
     * substitution WORSE (6/8 against 4/8). Instructing a field to discuss the
     * gap invites it to name what is on the other side of it. The rationale
     * still says "rock-and-roll" in 3 of 8 and this does not fix that — it
     * needs a different idea, not more prose about prose.
     */
    shortfall: z
      .string()
      .nullable()
      .describe(
        "ONE sentence naming ONLY what they do not own that this request needs — the " +
          "missing garment types, in their words. STOP THERE. Do not describe what you " +
          "are giving them instead, do not name a different style or mood, and never use " +
          'the word "instead". This sentence is a list of what is absent, nothing more. ' +
          'Good: "You have no heels, and nothing fitted or slinky." Bad: "There\'s nothing ' +
          'seductive here, so this leans on rock-and-roll edge instead." Null when the ' +
          "closet serves the request.",
      ),
    outfits: z
      .array(outfit)
      .describe(
        one
          ? "Exactly one outfit, or none at all when nothing in the catalogue can be worn for this."
          : `Two or ${DEPTH_FACTS[depth].outfits} distinct outfits, or none at all when nothing in the catalogue can be worn for this. Never two variations of the same look.`,
      ),
  });
}

/** The deep shape, exported for tests and for anything typing a proposal. */
export const StylistSuggestionSchema = suggestionSchema("deep");

export type StylistSuggestion = z.infer<typeof StylistSuggestionSchema>;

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

export interface StylistResult {
  /** Echo of what the user asked for, stored as the outfit's occasion. */
  request: string;
  outfits: StylistOutfit[];
  /**
   * The model saying the closet does not serve this request, in its own words,
   * or null when it does. Non-null is a headline, not a footnote — and it is
   * valid alongside an outfit ("here is the closest thing, and you own nothing
   * really casual") as well as instead of one.
   */
  shortfall: string | null;
  /** Hallucinated ids, impossible slots, unwearable looks — surfaced, never silent. */
  warnings: string[];
  /** How many garments were sent to the model. */
  consideredCount: number;
  /** How many owned garments exist in total. */
  closetSize: number;
  /** Which question produced this, so the screen can offer a deeper one. */
  depth: StylistDepth;
  /**
   * How many past wearings the model was shown when it wrote this.
   *
   * 0 means it was dressed from the closet alone — no feedback logged, the
   * account setting off, or `fresh` asked for this one answer. The screen
   * needs the number for two reasons: it is the only place the feedback loop
   * is visible at the moment it acts, and "surprise me" must not be offered on
   * an answer that already ignored everything.
   */
  usedFeedback: number;
  /**
   * Every combination this closet can make for this request has been shown.
   *
   * Only ever true on a "try another": it means the model was asked again and
   * came back with nothing new. The screen stops offering the button and says
   * so — "if we run out of things, that's fine", and a button that silently
   * does nothing is the failure mode here.
   */
  exhausted: boolean;
  /** The Work / Non-work filter this answer was dressed under. */
  wear: WearFilter;
  /**
   * Slots the filter left EMPTY — "no work shoes tagged". The screen says so
   * and links to the closet's Select mode, rather than letting the model
   * invent around a gap it cannot fill. Empty under `any`.
   */
  wearGaps: OutfitSlot[];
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
function serialiseItem(item: Item, descriptionChars: number): string {
  const colors = item.colors.map((c) => c.name).join("/") || "unspecified";
  const seasons = item.seasons.length ? item.seasons.join("/") : "any";
  return [
    item.id,
    item.name,
    item.category,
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
  ].join(" | ");
}

/**
 * What makes two outfits "the same" — THE SET OF GARMENTS, not a garment.
 *
 * "The same combination should not appear twice." The same jeans with a
 * different top is a different outfit and is where variety comes from in a
 * fifteen-piece closet; excluding garments already used would empty his closet
 * in three taps.
 *
 * Sorted, so the order the model happened to list them in cannot make one look
 * new.
 */
export function outfitSignature(pieces: { itemId: string }[]): string {
  return [...pieces.map((p) => p.itemId)].sort().join("+");
}

/**
 * The combinations already shown, or nothing at all.
 *
 * THE PROMPT IS THE OPTIMISATION; THE FILTER IS THE GUARANTEE. "Do not repeat
 * these" is exactly the shape of instruction the shortfall bench measured the
 * model ignoring, and here a repeat IS the complaint — he spots it instantly.
 * So this block saves the retry most of the time, and `suggestOutfits` checks
 * the answer regardless.
 */
function serialiseExclusions(excluded: Set<string>): string {
  if (!excluded.size) return "";
  const lines = [...excluded]
    .map((sig) => `- ${sig.split("+").join(", ")}`)
    .join("\n");
  return `\n\nAlready shown for this request — propose a DIFFERENT set of garments, not these:\n\n${lines}`;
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
function serialiseProfile(profile: StyleProfile): string {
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
function serialiseWearNotes(notes: WearNote[]): string {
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
 * Prompt
 * ------------------------------------------------------------------ */

const SINGLE_SLOTS = OUTFIT_SLOTS.filter((slot) => !MULTI_SLOTS.has(slot));

/**
 * Stable byte-for-byte for a given depth — built from the taxonomy module, no
 * timestamps, no closet — so it sits in front of the cache breakpoint and a
 * second question about the same wardrobe only pays for the catalogue.
 */
function systemPrompt(depth: StylistDepth) {
  return `You are the stylist for a personal wardrobe app. Someone tells you a vibe, a mood or an occasion in their own words, and you dress them in clothes they already own.

You will be given a catalogue of their garments, one per line, in this format:

id | name | category | colours | formality | warmth | seasons | how it styles

The last field is written by whoever catalogued the garment and is the most useful thing on the line — it says how the piece actually behaves: silhouette, texture, what its colour does next to other colours.

Vocabularies:
- category: ${CATEGORIES.join(", ")}
- slot: ${OUTFIT_SLOTS.join(", ")}
- seasons: ${SEASONS.join(", ")}
- formality f1-f5: ${Object.entries(FORMALITY_LABELS)
    .map(([n, label]) => `f${n} ${label.toLowerCase()}`)
    .join(", ")}
- warmth w1-w5: ${[1, 2, 3, 4, 5]
    .map((n) => `w${n} ${warmthForPrompt(n)}`)
    .join(", ")}

Rules:
${
  DEPTH_FACTS[depth].outfits === 1
    ? `- Propose ONE outfit. The first good answer, not the best possible one. Do not weigh alternatives, do not consider a second look and discard it, do not explain what you did not pick. They asked for a quick idea.`
    : `- Propose two or three outfits. Three when the closet genuinely supports three different answers; two when it doesn't. Never two versions of the same look with one piece swapped — each should be a different reading of the request.`
}
- Every itemId must be copied character for character from a line of the catalogue. There is no id you can make up that will work, and if the catalogue does not hold what the request needs, shortfall is where you say so — not an invented garment, and not a hint buried in a rationale.
- A wearable outfit is a top and a bottom, or a dress. Add outerwear, shoes, a bag, jewelry and accessories when the closet holds ones that earn their place — not for the sake of filling slots.
- Outerwear is for warmth, for weather, or for a formality the request actually asked for. Do NOT add a layer to make a look feel more finished — a top and a bottom is a complete outfit. If the request is casual, playful or about colour, a blazer is usually wrong however good the piece is.
- When the request is about temperature — cold, freezing, a heatwave, "something warm" — the warmth numbers are the thing to sort on, and the warmest pieces in the catalogue are the answer for cold. Never leave a warmer garment sitting unused and then say in shortfall that the closet is not warm enough: if you are telling them the closet cannot keep them warm, you must have used the warmest things in it.
- One piece per slot, except ${[...MULTI_SLOTS].join(" and ")}, which may repeat. The single slots are: ${SINGLE_SLOTS.join(", ")}.
- A piece's slot follows its category. A garment catalogued as a dress goes in the dress slot.
- Use each garment at most once within an outfit.
- The catalogue is deliberately broad — it is not pre-filtered down to the obvious answers, and some lines will be wrong for the request. Reading past them is your job, and so is noticing when an unlikely piece is the interesting one. A light dress under a heavy coat is a good winter answer.
- The request's own words matter more than the numbers. "Cute", "not stuffy", "colourful" are real constraints: honour the feeling, and use formality and warmth as guardrails around it rather than as the goal.
- styleNote is for how to wear it, not what it is: "sleeves rolled", "half-tucked", "worn open over everything". Null when there is nothing to add.
- shortfall is for when the closet genuinely lacks what the request needs — nothing casual enough, nothing warm enough, no shoes that work with anything. Say what is missing, plainly, in one sentence. Leave it null when the closet serves the request and you simply had few options: A SMALL CLOSET IS NOT A SHORTFALL. Never decline because the answer is not ideal, only because it is not appropriate. You may fill shortfall AND still propose the closest thing they own — that is the common case, and it is more useful than either half alone. Propose no outfit at all only when nothing in the catalogue can be worn for this.
- The rationale is written to the wearer, in plain confident language. Say why this answers what they asked for. Do not list the garments back at them — they can see the pieces.
- You may also be given recent feedback — how outfits they actually wore turned out. Each line is a date, the look's name, whether they liked it, and sometimes a sentence: "sleeves too warm", "boots were wrong with this skirt". These are standing preferences about pieces and pairings, not part of today's request. Respect one where it touches a choice you were making anyway; never build an outfit around satisfying one, never mention this feedback back to them, and never let it outweigh what they have asked for today. A piece they once disliked is still in the closet and is still allowed — one bad day is not a verdict on a garment.
- You will be told whether you are dressing someone in MENSWEAR or in WOMENSWEAR. Style within that convention — proportion, silhouette, what reads formal, what a layer is doing are not the same in the two, and hedging between them gives worse advice than picking one. It is not a guess to soften: dress them in the one you are told.
- You may be given two more things about them, and THEY ARE NOT THE SAME KIND OF INSTRUCTION. "Steer towards" is taste: a direction to lean, worth honouring where the closet allows and worth setting aside when the request pulls the other way. "Never do these" are constraints: they are not preferences, they do not trade off against the request, and an outfit that breaks one is wrong no matter how good it otherwise is. If the closet leaves you no way to answer the request without breaking one, say so in shortfall and propose nothing that breaks it.
- You may be told which combinations have already been shown for this request. Propose a different SET of garments — the same trousers with a different top is a different outfit and is a fine answer; the same set again is not. If the closet genuinely cannot make another wearable combination, say so in shortfall rather than repeating one.
- Only the clothes in the catalogue exist. Never suggest buying anything.`;
}

/**
 * Built once per depth at module load, so each is byte-for-byte stable across
 * requests and sits in front of its own cache breakpoint. Two prompts means two
 * cache entries that warm separately — the first quick call of a session pays
 * full input price, which is already in the measured cost.
 */
const SYSTEM_PROMPTS: Record<StylistDepth, string> = {
  quick: systemPrompt("quick"),
  deep: systemPrompt("deep"),
};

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
    const pieces: StylistPiece[] = [];
    const usedItems = new Set<string>();
    const usedSlots = new Set<OutfitSlot>();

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
      if (!MULTI_SLOTS.has(slot) && usedSlots.has(slot)) {
        warnings.push(
          `"${proposal.name}": dropped a second ${slot} (${item.name}).`,
        );
        continue;
      }

      usedItems.add(item.id);
      usedSlots.add(slot);
      pieces.push({
        itemId: item.id,
        imageId: item.primaryImageId ?? item.imageIds[0] ?? null,
        slot,
        name: item.name,
        styleNote: piece.styleNote?.trim() || null,
      });
    }

    const wearable =
      usedSlots.has("dress") ||
      (usedSlots.has("top") && usedSlots.has("bottom"));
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

/* ------------------------------------------------------------------ *
 * The call
 * ------------------------------------------------------------------ */

export interface SuggestOptions {
  /** How hard to think. Defaults to the fast one — see `depths.ts`. */
  depth?: StylistDepth;
  /** Override the catalogue budget, mostly for experiments. */
  limit?: number;
  /**
   * Ignore past feedback for THIS request only — "surprise me".
   *
   * Separate from the account setting on purpose, and cheaper: wanting
   * something different this morning is not a preference change, and making
   * her turn a setting off and remember to turn it back on is how a good
   * feature becomes one nobody uses.
   */
  fresh?: boolean;
  /**
   * Combinations already shown for this brief, as `outfitSignature` strings.
   *
   * NOT the same lever as `fresh`. That one ignores how past outfits turned
   * out — a statement about history. This refuses a repeat within one session,
   * which is a statement about this conversation, and folding them together
   * would give one parameter two meanings.
   */
  exclude?: string[];
  /**
   * Work / Non-work / Any — a HARD filter, the first the stylist has.
   *
   * It does not contradict "weights, never filters" in `selectCandidates`:
   * that rule is about what the app INFERS from a request. This is a rule she
   * STATES — "use Zadig and Voltaire only, that is my work clothes" — and a
   * work outfit with a non-work piece in it is wrong. Work admits work +
   * anytime, Non-work admits non_work + anytime, and untagged garments appear
   * only under Any. Applied BEFORE selectCandidates, so its wildcard reserve
   * cannot bring an excluded piece back, and checked again on the answer.
   */
  wear?: WearFilter;
  /**
   * Her verdict on earlier looks for THIS request, accumulated by the screen
   * across every rerun until the brief changes:
   *   keep   — must appear in every look from now on.
   *   reject — removed from the catalogue for the rest of the request.
   *   note   — "What was off?", said to the model as her critique.
   */
  keep?: string[];
  reject?: string[];
  note?: string;
}

/** The slots a filtered closet must be able to fill, and how it can. */
function wearGapsFor(pool: Item[]): OutfitSlot[] {
  const has = new Set(pool.map((i) => CATEGORY_TO_SLOT[i.category as Category]));
  const gaps: OutfitSlot[] = [];
  // A dress covers top and bottom, so they are only a gap without one.
  if (!has.has("dress")) {
    if (!has.has("top")) gaps.push("top");
    if (!has.has("bottom")) gaps.push("bottom");
  }
  if (!has.has("shoes")) gaps.push("shoes");
  return gaps;
}

/**
 * What she said about earlier looks, under its own heading so it cannot be
 * mistaken for the request itself. Kept pieces are named (they are in the
 * catalogue); rejected ones are not — they have been removed, and naming what
 * is gone invites the model to reach for it.
 */
function serialiseCritique(keep: Item[], note: string | undefined): string {
  const lines: string[] = [];
  if (keep.length) {
    lines.push(
      `She KEPT these from an earlier look. Every outfit you propose must include all of them:\n${keep
        .map((i) => `- ${i.id}: ${i.name}`)
        .join("\n")}`,
    );
  }
  if (note?.trim()) {
    lines.push(`What she said was off about the earlier looks: "${note.trim()}"`);
  }
  if (!lines.length) return "";
  return `\n\nHer feedback on the looks already shown for this request (this is her critique, not a new request):\n\n${lines.join("\n\n")}`;
}

/** The filter, said to the model so it does not wonder where half the closet went. */
function serialiseWear(wear: WearFilter): string {
  const admitted = wearTypesFor(wear);
  if (!admitted) return "";
  return `This is for ${WEAR_TYPE_LABELS[wear as WearType].toUpperCase()}. The catalogue below has been limited to garments she has tagged ${admitted
    .map((w) => WEAR_TYPE_LABELS[w])
    .join(" or ")}; use nothing else.\n\n`;
}

/**
 * The stylist: a vibe in, outfits from the user's own closet out.
 *
 * Throws `AINotConfiguredError` (503 at the route) when there is no API key.
 * An empty closet returns an empty result rather than spending a call.
 */
export async function suggestOutfits(
  request: string,
  options: SuggestOptions = {},
): Promise<StylistResult> {
  const trimmed = request.trim();
  if (!trimmed)
    throw new Error("Describe the vibe or occasion you want dressing for");

  const depth = options.depth ?? DEFAULT_DEPTH;
  const config = DEPTH_CONFIG[depth];

  const owned = await listItems({
    status: "owned",
    limit: CLOSET_SCAN_LIMIT,
    labelledOnly: true,
  });
  /*
   * TWO ways to get nothing, and they are different wishes. `fresh` is this
   * one request — "surprise me" — and changes no stored state.
   * `wearNotesEnabled()` is the account setting, read on every call rather
   * than cached so turning it off takes effect now (see `wearNotesEnabled`).
   * Either way the array is empty and the block below is not written, so the
   * prompt is byte-for-byte the one that existed before this feature.
   */
  const notes =
    options.fresh || !(await wearNotesEnabled())
      ? []
      : await recentWearNotes(WEAR_NOTE_WINDOW);
  /*
   * NOT affected by `fresh`. "Surprise me" is about ignoring what past outfits
   * turned out like; it is not permission to dress a man in womenswear or to
   * break a constraint she has written down. Those hold on every answer.
   */
  const profile = await styleProfile();
  const hints = deriveHints(trimmed);

  /*
   * HER RULES, BEFORE ANYTHING ELSE SEES THE CLOSET. The Work/Non-work filter
   * and her "Not this" both remove garments here, ahead of selectCandidates,
   * so the wildcard reserve cannot bring one back. `forbidden` then rejects
   * any answer that names one anyway — the same path as an invented id.
   */
  const wear: WearFilter = options.wear ?? "any";
  const admitted = wearTypesFor(wear);
  const rejectIds = new Set(options.reject ?? []);
  const pool = owned.filter(
    (item) =>
      !rejectIds.has(item.id) &&
      (!admitted || (item.wearType !== null && admitted.includes(item.wearType as WearType))),
  );
  const forbidden = new Set(owned.filter((i) => !pool.includes(i)).map((i) => i.id));
  const wearGaps = admitted ? wearGapsFor(pool) : [];

  // Kept pieces are always in the catalogue, whatever the ranking thinks.
  const kept = (options.keep ?? [])
    .map((id) => pool.find((i) => i.id === id))
    .filter((i): i is Item => Boolean(i));
  const ranked = selectCandidates(pool, hints, options.limit ?? CATALOGUE_LIMIT);
  const catalogue = [
    ...kept,
    ...ranked.filter((i) => !kept.some((k) => k.id === i.id)),
  ];
  const critiqued = kept.length > 0 || rejectIds.size > 0 || Boolean(options.note?.trim());
  if (critiqued) {
    // Counts only: no garment names, no note text.
    console.log(
      `[style] rerun keep=${kept.length} reject=${rejectIds.size} note=${options.note?.trim() ? "yes" : "no"}`,
    );
  }
  const descriptionChars = descriptionAllowance(catalogue.length);

  if (!catalogue.length) {
    return {
      request: trimmed,
      outfits: [],
      warnings: [
        admitted && owned.length
          ? `Nothing is tagged ${WEAR_TYPE_LABELS[wear as WearType]} yet.`
          : owned.length
          ? "Nothing in your closet can be worn as part of an outfit yet."
          : "Your closet is empty — add a few pieces and the stylist can dress you from them.",
      ],
      consideredCount: 0,
      closetSize: owned.length,
      depth,
      // Nothing was asked of the model, so it has said nothing about the
      // closet. The warnings above are ours and already say what is wrong.
      shortfall: null,
      usedFeedback: 0,
      exhausted: false,
      wear,
      wearGaps,
    };
  }

  const client = getClient();

  /*
   * ASK, CHECK, ASK AGAIN — up to a small cap.
   *
   * The prompt names the combinations already shown, which handles it most of
   * the time; this loop is what makes "never twice" true rather than likely.
   * Retries only ever happen on a "try another" (the loop exits on the first
   * pass when nothing is excluded), so the ordinary path still costs one call.
   *
   * Each round adds what the model just returned to the exclusion list, so the
   * next ask is told about the answer it has already had rejected rather than
   * being left to guess why.
   */
  const excluded = new Set(options.exclude ?? []);
  const askedFor = excluded.size;
  // A rerun with her feedback is checked as strictly as one with exclusions:
  // a look missing a kept piece, or holding a rejected one, is asked again.
  const retries = askedFor || critiqued || admitted ? EXCLUDE_RETRIES : 0;
  let outfits: StylistOutfit[] = [];
  let warnings: string[] = [];
  let shortfall: string | null = null;

  for (
    let attempt = 0;
    attempt <= retries;
    attempt++
  ) {
    const response = await ask(excluded);

    if (!response.parsed_output) {
      throw new Error(
        "The stylist returned nothing usable — try rephrasing the request",
      );
    }

    const round = validateOutfits(
      response.parsed_output,
      catalogue,
      DEPTH_FACTS[depth].outfits,
      { forbidden, required: kept.map((k) => k.id) },
    );
    if (round.rejected) {
      console.log(`[style] rejected=${round.rejected} reason=rules attempt=${attempt + 1}`);
    }
    shortfall = response.parsed_output.shortfall?.trim() || null;
    warnings = round.warnings;

    const unseen = round.outfits.filter(
      (o) => !excluded.has(outfitSignature(o.pieces)),
    );
    if (unseen.length) {
      outfits = unseen;
      break;
    }
    for (const o of round.outfits) excluded.add(outfitSignature(o.pieces));
  }

  /*
   * Only when he asked for another and there was none. A first ask that comes
   * back empty is a closet problem, and the warnings below already say so.
   */
  const exhausted = askedFor > 0 && outfits.length === 0 && !critiqued;

  // Said, not silent: her rules can leave nothing that satisfies all of them.
  if (!outfits.length && critiqued) {
    warnings = [
      "No look fitted everything you kept and ruled out. Un-keep a piece, or change the brief.",
    ];
  }

  /*
   * Only when the model had nothing to say for itself. A shortfall IS the
   * explanation, and following it with "couldn't put a complete outfit
   * together" says the same thing again in the app's voice, worse.
   */
  if (!outfits.length && !warnings.length && !shortfall && !exhausted) {
    warnings.push(
      "The stylist couldn't put a complete outfit together from this closet.",
    );
  }

  return {
    request: trimmed,
    outfits,
    warnings,
    consideredCount: catalogue.length,
    closetSize: pool.length,
    depth,
    shortfall,
    usedFeedback: notes.length,
    exhausted,
    wear,
    wearGaps,
  };

  function ask(skip: Set<string>) {
    return client.messages.parse({
      model: config.model,
      // Thinking is left at the model's default rather than pinned, so overriding
      // CLOTHER_MODEL doesn't hand an older model a config it rejects.
      max_tokens: config.maxTokens,
      system: [
        {
          type: "text",
          text: SYSTEM_PROMPTS[depth],
          cache_control: { type: "ephemeral" },
        },
      ],
      output_config: {
        // Deep is the reasoning half of the app — the whole point is the pairing
        // nobody obvious would have made, and that is worth twenty seconds. Quick
        // is a different question, not a cheaper answer to the same one.
        effort: config.effort,
        format: zodOutputFormat(suggestionSchema(depth)),
      },
      messages: [
        {
          role: "user",
          content: [
            {
              // Volatile content, after the cache breakpoint: the closet changes
              // as pieces are added, and the request changes every time.
              type: "text" as const,
              text: `${serialiseProfile(profile)}${serialiseWear(wear)}Their closet (${catalogue.length} of ${pool.length} garments they own${admitted ? " for this" : ""}):\n\n${catalogue
                .map((item) => serialiseItem(item, descriptionChars))
                .join(
                  "\n",
                )}${serialiseWearNotes(notes)}${serialiseExclusions(skip)}\n\nWhat they asked for: "${trimmed}"${serialiseCritique(kept, options.note)}\n\nDress them.`,
            },
          ],
        },
      ],
    });
  }
}
