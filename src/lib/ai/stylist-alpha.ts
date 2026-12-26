import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { getClient } from "./client";
import { metered } from "./usage";
import {
  CATALOGUE_LIMIT,
  QUICK_MODEL,
  WEAR_NOTE_WINDOW,
  deriveHints,
  descriptionAllowance,
  selectCandidates,
  serialiseItem,
  serialiseProfile,
  serialiseWearNotes,
  validateOutfits,
} from "./stylist";
import { applyHerRules, serialiseWear } from "./stylist-rules";
import {
  ALPHA_LEVELS,
  NUDGE_LABELS,
  REASON_LABELS,
  corePairs,
  lookSignature,
  pairingFlags,
  type AlphaAnswer,
  type AlphaLevel,
  type AlphaLook,
  type AlphaPiece,
  type MemoryEntry,
  type NudgeId,
  type WearChoice,
} from "./stylist-alpha-types";
import { listItems, type Item } from "@/lib/items/repo";
import { listOutfits, recentWearNotes } from "@/lib/outfits/repo";
import { currentAccountId, wearNotesEnabled } from "@/lib/accounts";
import { styleProfile } from "@/lib/profile";
import { CATEGORY_TO_SLOT, isLayer, OUTFIT_SLOTS, type Category, type OutfitSlot } from "@/lib/taxonomy";

/**
 * THE ALPHA STYLIST — "a delightful outfit, every time" (product-02, alpha-01).
 *
 * The only stylist since classic was deleted. The shared half — the catalogue
 * line, candidate selection, id validation, the profile and wear-note blocks —
 * is IMPORTED from `stylist.ts`, and nothing here is imported back.
 *
 * The division of labour is the sketch's: the model composes and explains; the
 * app remembers what she said, checks every look against it and decides what
 * counts as new. Those rules live in code so they cannot drift between rounds.
 */

/** The quick model, low effort — round 1 is three looks and must stay fast. */
const EFFORT = "low" as const;
const MAX_TOKENS = { spread: 3500, round: 2000 } as const;

/** One re-ask when a look breaks a rule the code enforces. */
const RETRIES = 1;

/** Main pieces, for "New pairing". A new bag is not a new outfit. */

/** Colours that do not make a look bolder, however much of them there is. */
const NEUTRALS = new Set([
  "black", "white", "grey", "gray", "charcoal", "navy", "beige", "cream", "ivory",
  "tan", "camel", "brown", "khaki", "taupe", "denim", "off-white", "stone", "nude",
]);

/* ------------------------------------------------------------------ *
 * Measured latency — "measure the time and show the real number"
 * ------------------------------------------------------------------ */

type Kind = "spread" | "round";
const timings: Record<Kind, number[]> = { spread: [], round: [] };

function recordTiming(kind: Kind, ms: number) {
  const list = timings[kind];
  list.push(ms);
  if (list.length > 20) list.shift();
}

/**
 * What the button promises, ROUNDED UP: the 75th percentile of what this
 * server actually measured, or a pessimistic guess before it has measured
 * anything. "An optimistic number is the one that makes the app feel slow."
 * In-process on purpose — it resets on deploy, which is when it should.
 */
export function estimateSeconds(kind: Kind): number {
  const list = [...timings[kind]].sort((a, b) => a - b);
  if (!list.length) {
    // Unmeasured: one look is never MORE work than three, so a round that has
    // not run yet borrows the spread's number rather than a fixed guess that
    // read "~6s" beside a measured "~5s" for three looks (alpha-06 review).
    if (kind === "round" && timings.spread.length) return estimateSeconds("spread");
    return kind === "spread" ? 12 : 6;
  }
  const p75 = list[Math.min(list.length - 1, Math.floor(list.length * 0.75))];
  return Math.max(1, Math.ceil(p75 / 1000));
}

/* ------------------------------------------------------------------ *
 * The closet she is allowed to be dressed from, this round
 * ------------------------------------------------------------------ */

interface Pool {
  owned: Item[];
  /** After the wear filter and every hard "no" — what may be proposed. */
  allowed: Item[];
  keeps: Item[];
  /** Slots the wear filter left empty. */
  wearGaps: OutfitSlot[];
}

function hardRules(memory: MemoryEntry[]) {
  const keep = new Set<string>();
  const reject = new Set<string>();
  const noColour = new Set<string>();
  const noCategory = new Set<string>();
  for (const m of memory) {
    if (m.kind === "keep") keep.add(m.value);
    if (m.kind === "reject") reject.add(m.value);
    if (m.kind === "no_colour") noColour.add(m.value.toLowerCase());
    if (m.kind === "no_category") noCategory.add(m.value.toLowerCase());
  }
  // Keep beats reject for the same piece: the later tap is the answer, and
  // the client removes the older entry — this is only belt and braces.
  for (const id of keep) reject.delete(id);
  return { keep, reject, noColour, noCategory };
}

function primaryColour(item: Item): string | null {
  return item.colors[0]?.name?.toLowerCase() ?? null;
}

function itemNoun(item: Item): string {
  return (item.subcategory || item.category).toLowerCase();
}

/**
 * The whole closet, narrowed by what she has said. The wear filter is the
 * FIRST thing applied, before candidate selection, so no later step — the
 * wildcard reserve, a swap, a nudge — can bring a filtered-out piece back.
 */
async function pool(wear: WearChoice, memory: MemoryEntry[]): Promise<Pool> {
  const owned = await listItems({ status: "owned", limit: 2000, labelledOnly: true });
  const rules = hardRules(memory);
  /*
   * The wear filter and keep / not-this are Builder 2's `applyHerRules`, the
   * same implementation classic uses. The alpha adds only what classic has no
   * words for: "no black today" and "no skirts today".
   */
  const her = applyHerRules(owned, { wear, keep: [...rules.keep], reject: [...rules.reject] });
  const keepIds = new Set(her.kept.map((i) => i.id));
  const allowed = her.pool.filter((item) => {
    if (!CATEGORY_TO_SLOT[item.category as Category]) return false;
    if (keepIds.has(item.id)) return true; // a keep outranks a colour/category no
    const colour = primaryColour(item);
    if (colour && rules.noColour.has(colour)) return false;
    // By noun, category, or SLOT: "Remove from look" writes the slot, so taking
    // out a top also keeps an activewear top from coming back (alpha-07).
    if (
      rules.noCategory.has(itemNoun(item)) ||
      rules.noCategory.has(item.category) ||
      rules.noCategory.has(CATEGORY_TO_SLOT[item.category as Category] ?? "")
    )
      return false;
    return true;
  });
  return { owned, allowed, keeps: her.kept, wearGaps: her.wearGaps };
}

/* ------------------------------------------------------------------ *
 * What is new to her
 * ------------------------------------------------------------------ */

/** Every pair of main pieces that has ever been saved together — the one
 *  history both isNewPairing and isVerifiedFamiliar are measured against.
 *  A worn outfit is a saved outfit, so wearings are covered too. */
async function savedPairs(): Promise<Set<string>> {
  const pairs = new Set<string>();
  // "all", ARCHIVED INCLUDED. This is history, not a list: a pair she saved
  // and later archived is still a pair she has put together, so calling it a
  // "New pairing" would be false, and "Familiar" stays a true statement about
  // the past. Nothing here re-shows the archived look itself.
  for (const outfit of await listOutfits(500, "all")) for (const pair of corePairs(outfit.pieces)) pairs.add(pair);
  return pairs;
}

/* ------------------------------------------------------------------ *
 * Nudges and swaps — rules, not the model
 * ------------------------------------------------------------------ */

/**
 * Up to four nudges, each one this closet can actually deliver for THIS look.
 * Computed against `allowed`, so a nudge only a filtered-out or rejected piece
 * could satisfy is never offered.
 */
export function nudgesFor(look: AlphaPiece[], allowed: Item[]): NudgeId[] {
  const inLook = new Set(look.map((p) => p.itemId));
  const others = allowed.filter((i) => !inLook.has(i.id));
  const slotOf = (i: Item) => CATEGORY_TO_SLOT[i.category as Category];
  const slots = new Set(look.map((p) => p.slot));
  const bySlot = (slot: OutfitSlot) => look.find((p) => p.slot === slot);
  const clothing = look.filter((p) => ["top", "bottom", "dress", "outerwear"].includes(p.slot));
  const maxWarmth = Math.max(0, ...clothing.map((p) => p.warmth));
  const minWarmth = Math.min(6, ...clothing.map((p) => p.warmth));

  const can: Record<NudgeId, boolean> = {
    bolder: others.some((i) => {
      const c = primaryColour(i);
      return Boolean(c && !NEUTRALS.has(c)) && slots.has(slotOf(i) as OutfitSlot);
    }),
    less_formal: others.some((i) => {
      const cur = bySlot(slotOf(i) as OutfitSlot);
      return cur ? i.formality < cur.formality : false;
    }),
    more_formal: others.some((i) => {
      const cur = bySlot(slotOf(i) as OutfitSlot);
      return cur ? i.formality > cur.formality : false;
    }),
    swap_shoes: slots.has("shoes") && others.some((i) => slotOf(i) === "shoes"),
    add_layer:
      !slots.has("outerwear") &&
      !look.some((p) => p.layer) &&
      others.some((i) => slotOf(i) === "outerwear" || isLayer(i)),
    warmer: others.some(
      (i) => ["top", "outerwear", "dress"].includes(slotOf(i) ?? "") && i.warmth > maxWarmth,
    ),
    lighter: others.some(
      (i) => ["top", "outerwear", "dress"].includes(slotOf(i) ?? "") && i.warmth < minWarmth,
    ),
  };
  return (Object.keys(can) as NudgeId[]).filter((n) => can[n]).slice(0, 4);
}

/**
 * Swap candidates for one piece: same slot, from what she may wear, closest in
 * formality and warmth first — a swap should change the piece, not the look.
 * `limit` 3 for the sheet (screen 5); more for Make it yours (screen 7).
 */
/** Slots she took out of the look: "Remove from look" writes a no_category
 *  whose value is a SLOT (alpha-07). The same entry, not a second mechanism. */
export function removedSlotsOf(memory: MemoryEntry[]): Set<OutfitSlot> {
  const slots = new Set<OutfitSlot>();
  for (const m of memory)
    if (m.kind === "no_category" && (OUTFIT_SLOTS as readonly string[]).includes(m.value)) slots.add(m.value as OutfitSlot);
  return slots;
}

export async function swapCandidates(input: {
  wear: WearChoice;
  memory: MemoryEntry[];
  /** The piece being swapped — or, for an empty slot, the slot to fill. */
  itemId?: string;
  slot?: OutfitSlot;
  look: string[];
  limit: number;
}): Promise<AlphaPiece[]> {
  const { owned, allowed } = await pool(input.wear, input.memory);
  const current = input.itemId ? owned.find((i) => i.id === input.itemId) : undefined;
  const slot = current ? CATEGORY_TO_SLOT[current.category as Category] : input.slot;
  if (!slot) return [];
  const inLook = new Set(input.look);
  return allowed
    .filter((i) => CATEGORY_TO_SLOT[i.category as Category] === slot && !inLook.has(i.id))
    .map((i) => ({
      item: i,
      score: current
        ? -Math.abs(i.formality - current.formality) -
          0.5 * Math.abs(i.warmth - current.warmth) +
          (primaryColour(i) !== primaryColour(current) ? 0.3 : 0) -
          // A cardigan swaps for another cardigan before it swaps for a tee.
          (isLayer(i) !== isLayer(current) ? 3 : 0)
        : 0,
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, input.limit)
    .map(({ item }) => toPiece(item, slot as OutfitSlot, null));
}

/**
 * "See all your bags" (alpha-09): EVERY garment for a slot, not the best six.
 * The For filter stays hard — outside it is not listed, only counted — while a
 * piece she said "Not this" to is listed and flagged, because picking it here
 * is her changing her mind, which the client turns into lifting that no.
 */
export async function slotCloset(input: {
  wear: WearChoice;
  memory: MemoryEntry[];
  itemId?: string;
  slot?: OutfitSlot;
  look: string[];
}): Promise<{ pieces: (AlphaPiece & { notThis: boolean; inLook: boolean })[]; hiddenByWear: number }> {
  const owned = await listItems({ status: "owned", limit: 2000, labelledOnly: true });
  const current = input.itemId ? owned.find((i) => i.id === input.itemId) : undefined;
  const slot = current ? CATEGORY_TO_SLOT[current.category as Category] : input.slot;
  if (!slot) return { pieces: [], hiddenByWear: 0 };
  const inSlot = owned.filter((i) => CATEGORY_TO_SLOT[i.category as Category] === slot);
  const admitted = new Set(applyHerRules(inSlot, { wear: input.wear }).pool.map((i) => i.id));
  const rejected = new Set(input.memory.filter((m) => m.kind === "reject").map((m) => m.value));
  const inLook = new Set(input.look);
  const pieces = inSlot
    .filter((i) => admitted.has(i.id))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((i) => ({ ...toPiece(i, slot, null), notThis: rejected.has(i.id), inLook: inLook.has(i.id) }));
  return { pieces, hiddenByWear: inSlot.length - pieces.length };
}

function toPiece(item: Item, slot: OutfitSlot, styleNote: string | null): AlphaPiece {
  return {
    itemId: item.id,
    imageId: item.primaryImageId ?? item.imageIds[0] ?? null,
    slot,
    layer: isLayer(item),
    name: item.name,
    styleNote,
    category: item.category,
    subcategory: item.subcategory ?? null,
    colour: primaryColour(item),
    formality: item.formality,
    warmth: item.warmth,
  };
}

/* ------------------------------------------------------------------ *
 * The model
 * ------------------------------------------------------------------ */

const PieceSchema = z.object({
  itemId: z.string().describe("The id of a garment, copied exactly from the catalogue."),
  slot: z.enum([...OUTFIT_SLOTS]).describe("Where this piece sits. Must match the garment's category."),
  styleNote: z
    .string()
    .nullable()
    .describe(
      "Optional short instruction for wearing it — 'sleeves rolled', 'tucked in', 'over the striped tee'. " +
        "May name only garments that are pieces of THIS look. Null when none.",
    ),
});

/*
 * The `name` and `why` field descriptions, exported because the outfit
 * re-description (lib/ai/redescribe.ts, outfit-edit-01) writes the same two
 * fields for an edited look. One copy: the name description is a measured fix
 * (CLAUDE.md, "the `name` field") and a second copy would drift from it.
 */
export const NAME_DESCRIPTION =
  "Short evocative name for the look, max 5 words. Name it for what the look is MADE of — " +
  "the materials, colours and textures OF THE PIECES IN THIS OUTFIT. Never name a garment the " +
  'look does not contain. Never [garment] + [occasion], never a stock phrase. Good: "Burgundy ' +
  'on Green". Bad: "Easy Elegance", "Wrap Dress Dinner".';
export const WHY_DESCRIPTION =
  "ONE short sentence to the wearer on what is interesting about this look — the pairing, not a " +
  "list of the items.";

function lookSchema(withLevel: boolean) {
  return z.object({
    ...(withLevel
      ? { level: z.enum(ALPHA_LEVELS).describe("familiar = the safe look, stretch = one real move, wild = the wild card — one of each.") }
      : {}),
    // The same field description classic's quick path was fixed with (see
    // CLAUDE.md, "the `name` field"). Flat names are a description problem.
    name: z
      .string()
      .describe(NAME_DESCRIPTION),
    pieces: z.array(PieceSchema).describe("Head to toe. A top and a bottom, or a dress, is required."),
    // alpha-13. Dominik missed classic's deep rationale — "cherry vibes in the
    // middle of the summer, shining through the white… a vision". `why` is
    // the practical line; this is the mood. Won in the DESCRIPTION, not a
    // prompt rule, with the same guardrails `name` needed.
    vision: z
      .string()
      .describe(
        "ONE short evocative sentence, to the wearer, that paints wearing THIS look — the mood, the " +
          "moment, the image — so they want to put it on. Build it from the colours, materials and " +
          "textures of THE PIECES IN THIS OUTFIT; never name a garment the look does not contain. No " +
          'stock phrases, no generic praise, no practical advice (that is `why`). Good: "Oxblood and ' +
          'flannel for a crisp morning — warm, a little bookish, quietly expensive." Bad: "A stylish, ' +
          'effortless look you will love."',
      ),
    why: z
      .string()
      .describe(WHY_DESCRIPTION),
    gaveWay: z
      .string()
      .nullable()
      .describe(
        "When two of the things they said this session pulled against each other, ONE sentence naming " +
          'which one gave way and how far: "Less formal gave way a little: the skirt is midi." Null when ' +
          "nothing gave way. Never use this to apologise for the closet.",
      ),
  });
}

function answerSchema(kind: Kind) {
  return z.object({
    shortfall: z
      .string()
      .nullable()
      .describe(
        "ONE sentence naming ONLY what they do not own that this request needs. STOP THERE — do not " +
          'describe a substitute and never use the word "instead". Null when the closet serves it.',
      ),
    looks: z
      .array(lookSchema(kind === "spread"))
      .describe(
        kind === "spread"
          ? "Exactly three looks: one safe (level familiar), one stretch, one wild. Three different SETS of garments."
          : "Exactly one look.",
      ),
  });
}

const SYSTEM = `You are the stylist in a personal wardrobe app, and your job is a DELIGHTFUL outfit — not a perfect one. Delightful means something from their own closet they would not have put together themselves. Handing back the black trousers and black top they wear every day adds nothing.

You are given their catalogue, one garment per line:

id | name | category | fit | colours | formality | warmth | seasons | how it styles

Some lines end with her note: "…" — the owner's own words about that garment. Her notes on a garment are her rules for when to wear it, and they outrank your own reading of the garment.

Rules:
- Every itemId must be copied character for character from a catalogue line. Only the clothes in the catalogue exist; never suggest buying anything.
- A wearable outfit is a top and a bottom, or a dress. Add outerwear, shoes, a bag, jewelry and accessories when they earn their place. Outerwear is for warmth, weather, or a formality the request asked for — never just to make a look feel finished.
- One piece per slot, except: tops LAYER (up to three — a tee under a shirt, a vest or cardigan over a long sleeve), and accessory and jewelry may repeat. A top marked "layer" (a cardigan, an overshirt) is worn open over another top OR over a dress; its slot is still top. A piece's slot follows its category. Each garment at most once in a look.
- Every garment you mention anywhere — in a styleNote, the name, why or vision — must be one of the look's pieces. If a layer is worth wearing underneath, put it IN the pieces.
- When the request is about temperature, sort on the warmth numbers: the warmest pieces in the catalogue are the answer for cold. Never leave a warmer garment unused and then say in shortfall that the closet is not warm enough.

A SPREAD is three looks at three levels of risk. The levels describe the LOOK, not their history — you are not shown what they usually wear, so never say a look is familiar to them or what they "usually" do (the app checks their saved outfits itself):
- familiar: the safe one — an easy, proven kind of combination: classic proportions, colours that plainly go together. Safe, but still good.
- stretch: one real move — an unexpected pairing, a less obvious piece, a colour combination with some tension. Still easy to wear.
- wild: a real risk that still answers the request. The unexpected proportion, the colour that should not work and does.
The three must be three different SETS of garments, and the wild one should not be the stretch one with a single swap.

A ROUND after the first works on ONE look they reacted to. Stay close to it unless told to move further: change what they asked to change and not much else.

What they said this session is given as a list. Every item applies to every look, not just the next one. Kept pieces must be in every look. Pieces they said no to are already gone from the catalogue. "Too formal", "less formal", "warmer", a note in their words — these are asks you weigh. When two asks pull against each other, satisfy the stronger and say in gaveWay which gave way; never silently ignore one.

The person is described in up to four blocks. When you are told you are dressing a man in menswear or a woman in womenswear, style within that convention — proportion, silhouette, what reads formal, what a layer is doing — and never hedge between the two. "Steer towards" is taste to lean into. "Never do these" are constraints — an outfit that breaks one is wrong however good it is. Recent wear feedback, if present, is a standing note on pieces and pairings; never mention it back to them.

shortfall is only for when the closet genuinely lacks what the request needs — never because the answer is not ideal. A small closet is not a shortfall.`;

function serialiseMemory(memory: MemoryEntry[], byId: Map<string, Item>): string {
  if (!memory.length) return "";
  const lines = memory.map((m) => {
    switch (m.kind) {
      case "keep":
        return `- KEEP ${byId.get(m.value)?.name ?? m.value} (${m.value}) — it must be in every look`;
      case "reject":
        return `- Not ${byId.get(m.value)?.name ?? "that piece"}`;
      case "no_colour":
        return `- No ${m.value} today`;
      case "no_category":
        return (OUTFIT_SLOTS as readonly string[]).includes(m.value)
          ? `- No ${m.value} in the look — they took it out. Leave that slot empty.`
          : `- No ${m.value} today`;
      case "reason":
        return `- ${REASON_LABELS[m.value]}`;
      case "nudge":
        return `- ${NUDGE_LABELS[m.value]}`;
      case "note":
        return `- In their words: "${m.value}"`;
      case "miss":
        return `- This whole look missed — do not come back near it: ${m.value
          .split("+")
          .map((id) => byId.get(id)?.name ?? "a piece")
          .join(", ")}`;
    }
  });
  return `\n\nWhat they have said this session (every line still applies):\n${lines.join("\n")}`;
}

/* ------------------------------------------------------------------ *
 * The call
 * ------------------------------------------------------------------ */

export interface AlphaAsk {
  kind: Kind;
  request: string;
  wear: WearChoice;
  memory: MemoryEntry[];
  /** Signatures already shown this session — never shown again. */
  shown: string[];
  /** Round 2+: the look being worked on, with any swaps she made. */
  base?: string[];
  /** "None of these": move further away than the last spread did. */
  further?: boolean;
  /** Adjust: the whole current look. The answer must share all but two of it. */
  anchor?: string[];
}

/**
 * How much of the anchor an adjusted look must keep: all but two pieces, and
 * at least one — but never a piece she has rejected since. ENFORCED here, not
 * only asked for: "stay close" as a prompt rule alone is the shape of
 * instruction the shortfall bench measured the model ignoring.
 */
export function anchorShareNeeded(anchor: string[], rejected: Set<string>): number {
  const keepable = anchor.filter((id) => !rejected.has(id)).length;
  return Math.min(keepable, Math.max(1, anchor.length - 2));
}

export async function alphaSuggest(ask: AlphaAsk): Promise<AlphaAnswer> {
  const started = Date.now();
  const { owned, allowed, keeps, wearGaps } = await pool(ask.wear, ask.memory);
  const byId = new Map(owned.map((i) => [i.id, i]));

  const hints = deriveHints(ask.request);
  // Kept pieces are guaranteed a line: the candidate budget must not be what
  // decides whether she can keep a piece.
  const selected = selectCandidates(allowed, hints, CATALOGUE_LIMIT);
  const catalogue = [...keeps.filter((k) => !selected.some((s) => s.id === k.id)), ...selected];
  const allowedIds = new Set(catalogue.map((i) => i.id));

  if (!catalogue.length) {
    return {
      looks: [],
      shortfall: null,
      ms: 0,
      exhausted: false,
      wearGaps,
      estimates: { spread: estimateSeconds("spread"), round: estimateSeconds("round") },
    };
  }

  const [profile, notes, pairs] = await Promise.all([
    styleProfile(),
    (await wearNotesEnabled()) ? recentWearNotes(WEAR_NOTE_WINDOW) : Promise.resolve([]),
    savedPairs(),
  ]);
  const shown = new Set(ask.shown);
  const keepIds = keeps.map((k) => k.id);
  const want = ask.kind === "spread" ? 3 : 1;
  const removedSlots = removedSlotsOf(ask.memory);
  const anchorNeed = ask.anchor?.length
    ? anchorShareNeeded(ask.anchor, new Set(ask.memory.filter((m) => m.kind === "reject").map((m) => m.value)))
    : 0;
  const chars = descriptionAllowance(catalogue.length);
  const client = getClient();
  const accountForCost = await currentAccountId();

  const looks: AlphaLook[] = [];
  let shortfall: string | null = null;
  for (let attempt = 0; attempt <= RETRIES && looks.length < want; attempt++) {
    // One cost row per call (cost-01), every retry included.
    const response = await metered(accountForCost, "style_alpha", QUICK_MODEL, () =>
      client.messages.parse({
        model: QUICK_MODEL,
        max_tokens: MAX_TOKENS[ask.kind],
        system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
        output_config: { effort: EFFORT, format: zodOutputFormat(answerSchema(ask.kind)) },
        messages: [{ role: "user", content: [{ type: "text", text: userText() }] }],
      }),
    );
    const parsed = response.parsed_output;
    if (!parsed) throw new Error("The stylist returned nothing usable");
    shortfall = parsed.shortfall?.trim() || shortfall;

    for (const proposal of parsed.looks) {
      if (looks.length >= want) break;
      // A piece outside what she may wear rejects the WHOLE look — the same
      // path as an invented id. Dropping just the piece would leave a work
      // outfit that was only ever one garment away from breaking the filter.
      if (proposal.pieces.some((p) => !allowedIds.has(p.itemId))) continue;
      const { outfits } = validateOutfits(
        { shortfall: null, outfits: [{ name: proposal.name, rationale: proposal.why, pieces: proposal.pieces }] },
        catalogue,
        1,
        // A removed slot rejects the look IN CODE, not by prompt alone; the
        // pool already leaves those pieces out, this is the second lock.
        { removedSlots, required: keepIds },
      );
      const outfit = outfits[0];
      if (!outfit) continue;
      /*
       * A look that lost a piece in validation is REJECTED WHOLE (layer-01).
       * Its name, why and styleNotes were written about the piece that was
       * dropped — "over the black ribbed long sleeve" on a look with no long
       * sleeve, which the try-on then invented. Same rule as a forbidden
       * piece: a look missing a piece is not the look that was described.
       */
      if (outfit.pieces.length < proposal.pieces.length) continue;
      const ids = new Set(outfit.pieces.map((p) => p.itemId));
      if (keepIds.some((k) => !ids.has(k))) continue; // a keep that went missing
      if (ask.kind === "round" && ask.anchor?.length) {
        const shared = ask.anchor.filter((id) => ids.has(id)).length;
        if (shared < anchorNeed) continue; // not "this, slightly different"
      }
      const sig = lookSignature(outfit.pieces);
      if (shown.has(sig)) continue; // never the same set twice in a session
      shown.add(sig);
      const pieces = outfit.pieces.map((p) => toPiece(byId.get(p.itemId)!, p.slot, p.styleNote ?? null));
      const level = "level" in proposal ? (proposal.level as AlphaLevel) : null;
      if (level && looks.some((l) => l.level === level)) continue;
      looks.push({
        level,
        name: outfit.name,
        vision: proposal.vision,
        why: proposal.why,
        gaveWay: proposal.gaveWay?.trim() || null,
        pieces,
        ...pairingFlags(pieces, pairs),
        nudges: nudgesFor(pieces, allowed),
      });
    }
  }

  // Familiar/safe, stretch, wild — in that order on screen, whatever order came back.
  looks.sort(
    (a, b) => ALPHA_LEVELS.indexOf(a.level ?? "familiar") - ALPHA_LEVELS.indexOf(b.level ?? "familiar"),
  );
  const ms = Date.now() - started;
  recordTiming(ask.kind, ms);
  console.warn(
    `[alpha] ${ask.kind} looks=${looks.length} memory=${ask.memory.length} further=${ask.further ? "yes" : "no"} ms=${ms}`,
  );
  return {
    looks,
    shortfall,
    ms,
    exhausted: looks.length === 0 && ask.shown.length > 0,
    wearGaps,
    // ONE source for every "~Ns" on screen: the server's measured p75 per
    // kind, rounded up — never the last call's own time for one button and
    // the boot estimate for the other.
    estimates: { spread: estimateSeconds("spread"), round: estimateSeconds("round") },
  };

  function userText() {
    const base = ask.base?.length
      ? `\n\nThe look they are working on:\n${ask.base
          .map((id) => byId.get(id))
          .filter((i): i is Item => Boolean(i))
          .map((i) => `- ${i.id} ${i.name}`)
          .join("\n")}`
      : "";
    const avoid = shown.size
      ? `\n\nAlready shown this session — propose different SETS of garments:\n${[...shown]
          .map((s) => `- ${s.split("+").join(", ")}`)
          .join("\n")}`
      : "";
    const direction =
      ask.kind === "spread"
        ? ask.further
          ? "\n\nNone of the last three worked. Move FURTHER away from them than they were from each other — a cold round should jump, not creep. Give a spread of three."
          : "\n\nGive a spread of three: familiar (safe), stretch, wild."
        : ask.anchor?.length
          ? `\n\nThey want THIS look, slightly different. Keep at least ${anchorNeed} of its pieces exactly and change one or two — only what they asked to change. Give one look.`
          : "\n\nThey liked this look. Stay close: change what they asked to change and not much else. Give one look.";
    return `${serialiseProfile(profile)}${serialiseWear(ask.wear)}Their closet (${catalogue.length} of ${owned.length} garments):\n\n${catalogue
      .map((i) => serialiseItem(i, chars))
      .join("\n")}${serialiseWearNotes(notes)}${serialiseMemory(ask.memory, byId)}${base}${avoid}\n\nHow they want to feel: "${ask.request}"${direction}`;
  }
}

/* ------------------------------------------------------------------ *
 * Restyle — she added a piece; the stylist writes around HER set
 * ------------------------------------------------------------------ */

/**
 * layer-01. Dominik: "we need a way to add something else, even if you don't
 * agree with it… and then you need to figure out how to style it." She adds
 * any garment of hers to a look; the pieces are now HERS and stay exactly as
 * they are. This writes the words around them — name, vision, why, and a
 * styleNote per piece — so How to wear it describes the look on screen.
 *
 * Like redescribe.ts, the model is handed THESE pieces only: it never learns
 * what the look was before, so it has no "instead of" to write. And a note
 * for an id that is not in the set is dropped, not shown.
 */
const RESTYLE_TOKENS = 900;

const RestyleSchema = z.object({
  name: z.string().describe(NAME_DESCRIPTION),
  vision: z
    .string()
    .describe(
      "ONE short evocative sentence, to the wearer, that paints wearing THIS look, built from the colours, " +
        "materials and textures of these pieces. Never name a garment that is not listed.",
    ),
  why: z.string().describe(WHY_DESCRIPTION),
  notes: z
    .array(
      z.object({
        itemId: z.string().describe("A listed garment's id, copied exactly."),
        styleNote: z
          .string()
          .nullable()
          .describe(
            "Short instruction for wearing it in THIS look — 'tucked in', 'under the vest, cuffs showing'. " +
              "Name only listed garments. Null when none.",
          ),
      }),
    )
    .describe("How to wear it: one entry per garment that needs a word, layering order first."),
});

const RESTYLE_SYSTEM =
  "You are the stylist in a personal wardrobe app. The wearer has put this outfit together themselves, " +
  "from their own closet, and it is final — every piece listed stays. Your job is to make it work: say how " +
  "to wear each piece together (what goes over or under what, tucks, rolls, how the layers sit) and why the " +
  "look works. Even an unusual combination gets a real answer, never a refusal or a warning. Write ONLY about " +
  "the listed garments. Each line reads: id | name | category | fit | colours | formality | warmth | seasons | " +
  "description, sometimes ending with the owner's own note.";

export async function restyleLook(input: {
  request: string;
  pieces: { itemId: string; slot: OutfitSlot }[];
}): Promise<Pick<AlphaLook, "name" | "vision" | "why" | "pieces">> {
  const owned = await listItems({ status: "owned", limit: 2000, labelledOnly: false });
  const byId = new Map(owned.map((i) => [i.id, i]));
  // The slot is read off the garment, never trusted from the client.
  const items = input.pieces
    .map((p) => {
      const item = byId.get(p.itemId);
      const slot = item ? CATEGORY_TO_SLOT[item.category as Category] : null;
      return item && slot ? { p: { itemId: p.itemId, slot }, item } : null;
    })
    .filter((x) => x !== null);
  if (!items.length) throw new Error("None of those pieces are in this closet");

  const profile = await styleProfile();
  const chars = descriptionAllowance(items.length);
  const text = [
    serialiseProfile(profile).trim() || null,
    `They asked for: "${input.request}"`,
    `The outfit:\n${items.map(({ p, item }) => `${serialiseItem(item, chars)} | worn as ${p.slot}`).join("\n")}`,
    "Style this exact outfit.",
  ]
    .filter(Boolean)
    .join("\n\n");

  const started = Date.now();
  const response = await metered(await currentAccountId(), "style_restyle", QUICK_MODEL, () =>
    getClient().messages.parse({
      model: QUICK_MODEL,
      max_tokens: RESTYLE_TOKENS,
      system: RESTYLE_SYSTEM,
      output_config: { effort: EFFORT, format: zodOutputFormat(RestyleSchema) },
      messages: [{ role: "user", content: [{ type: "text", text }] }],
    }),
  );
  const parsed = response.parsed_output;
  if (!parsed?.why?.trim()) throw new Error("The stylist returned nothing usable");
  const notes = new Map(parsed.notes.map((n) => [n.itemId, n.styleNote?.trim() || null]));
  console.warn(`[alpha] restyle pieces=${items.length} notes=${notes.size} ms=${Date.now() - started}`);
  return {
    name: parsed.name.trim().slice(0, 120),
    vision: parsed.vision.trim(),
    why: parsed.why.trim(),
    pieces: items.map(({ p, item }) => toPiece(item, p.slot, notes.get(p.itemId) ?? null)),
  };
}
