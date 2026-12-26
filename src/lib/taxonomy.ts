/**
 * Single source of truth for wardrobe vocabulary.
 * UI filters, AI prompts and validation all read from here.
 */

export const CATEGORIES = [
  "top",
  "bottom",
  "dress",
  "outerwear",
  "shoes",
  "accessory",
  "bag",
  "jewelry",
  "activewear",
  "swimwear",
  "sleepwear",
  "underwear",
  "other",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABELS: Record<Category, string> = {
  top: "Tops",
  bottom: "Bottoms",
  dress: "Dresses",
  outerwear: "Outerwear",
  shoes: "Shoes",
  accessory: "Accessories",
  bag: "Bags",
  jewelry: "Jewelry",
  activewear: "Activewear",
  swimwear: "Swimwear",
  sleepwear: "Sleepwear",
  underwear: "Underwear",
  other: "Other",
};

export const SEASONS = ["spring", "summer", "fall", "winter"] as const;
export type Season = (typeof SEASONS)[number];

export const PATTERNS = [
  "solid",
  "striped",
  "plaid",
  "checked",
  "floral",
  "graphic",
  "polka-dot",
  "animal",
  "geometric",
  "abstract",
  "other",
] as const;
export type Pattern = (typeof PATTERNS)[number];

/** 1 = loungewear, 5 = black tie. */
export const FORMALITY_LEVELS = [1, 2, 3, 4, 5] as const;
export const FORMALITY_LABELS: Record<number, string> = {
  1: "Loungewear",
  2: "Casual",
  3: "Smart casual",
  4: "Business / dressy",
  5: "Formal",
};

/**
 * How warm a garment is, 1 = hot weather only, 5 = deep winter.
 *
 * ONE TABLE, because there were two and they disagreed. The buttons read
 * Airy/Light/Mid/Warm/Heavy from a list in `ItemForm`, the hint underneath
 * them read Very light/Light/Medium/Warm/Very warm from here — two vocabularies
 * for one field, both on screen at the same time, kept in sync by nobody.
 *
 * AND BOTH CHANGED AXIS HALFWAY UP. Airy, Light, Mid and Very light, Light,
 * Medium are all about WEIGHT; "Warm" and "Very warm" are about TEMPERATURE.
 * That is why neither set read cleanly, and it is the defect underneath the
 * duplication. The garment trade sizes knits by weight — lightweight,
 * midweight, heavyweight — so the scale is weight all the way up.
 *
 * `short` exists because five full words do not fit a 430px picker at a fifth
 * of the width each. It is DERIVED HERE, beside the full form, rather than
 * hand-written in a component — writing it in the component is precisely how
 * the divergence happened.
 *
 * `warmth` is the temperature gloss, and it is NOT redundant. These labels are
 * not display-only: they are the vocabulary in the stylist's catalogue line and
 * in both system prompts. "Temperature requests sort on the warmth numbers" is
 * a measured fix — the stylist once picked a w2 tee over a w3 sweatshirt for
 * "warm, it is cold outside" — and a scale whose five words contain no
 * temperature term at all takes the model's handle on that away. So a person
 * reads weight and the model is told both.
 *
 * Stored values stay 1-5 integers. This is labelling only: no migration, and
 * nothing loses the setting it already has.
 */
export const WARMTH_SCALE = [
  { label: "Ultralight", short: "Ultra", warmth: "barely warm" },
  { label: "Lightweight", short: "Light", warmth: "slightly warm" },
  { label: "Midweight", short: "Mid", warmth: "moderately warm" },
  { label: "Heavyweight", short: "Heavy", warmth: "warm" },
  { label: "Thermal", short: "Thermal", warmth: "very warm" },
] as const;

/** What a person reads under the picker. */
export const WARMTH_LABELS: Record<number, string> = Object.fromEntries(
  WARMTH_SCALE.map((step, i) => [i + 1, step.label]),
);

/** What fits ON the picker at 430px. */
export const WARMTH_STEPS: string[] = WARMTH_SCALE.map((step) => step.short);

/** What a model is told, carrying both axes. */
export function warmthForPrompt(n: number): string {
  const step = WARMTH_SCALE[n - 1];
  return step ? `${step.label.toLowerCase()} (${step.warmth})` : "?";
}

export const ITEM_STATUSES = ["owned", "laundry", "stored", "wishlist", "archived"] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

/**
 * What a garment is FOR. Every garment has one: a new garment is Anytime
 * (migration 019, his call — "you can't have no default"). Who chose it is
 * `wear_type_source`, so the app's Anytime stays distinguishable from hers.
 *
 * The stylist filter reads this as a HARD rule: Work means work + anytime,
 * Non-work means non_work + anytime. An untouched garment is Not for work
 * (022), so it never reaches a Work look until she says it may.
 */
export const WEAR_TYPES = ["anytime", "work", "non_work"] as const;
export type WearType = (typeof WEAR_TYPES)[number];

/**
 * Said as what the tag RESTRICTS, because restricting is the only reason to
 * set one: "Work only", "Not for work". "Non-work" was a system word.
 * Stored values do not change.
 */
export const WEAR_TYPE_LABELS: Record<WearType, string> = {
  anytime: "Anytime",
  work: "Work only",
  non_work: "Not for work",
};

/**
 * What a new garment is, until she says otherwise. Not for work since 022
 * (Dominik, 30 Sep: "not work should be the default"), so Work looks hold
 * only what she marked Work only or Anytime.
 */
export const DEFAULT_WEAR_TYPE: WearType = "non_work";

/** The wear types worth ink on a card or a closet chip: everything but the default. */
export const WEAR_TYPE_EXCEPTIONS = ["work", "anytime"] as const satisfies readonly WearType[];

/** Who chose a garment's wear type. See migration 019. */
export const WEAR_TYPE_SOURCES = ["her", "default"] as const;
export type WearTypeSource = (typeof WEAR_TYPE_SOURCES)[number];

/** Which garment types a stylist filter admits. `any` admits everything. */
export const WEAR_FILTERS = ["any", "work", "non_work"] as const;
export type WearFilter = (typeof WEAR_FILTERS)[number];

/** The stylist's "For" dropdown. A request is FOR something; a garment is worn for it. */
export const WEAR_FILTER_LABELS: Record<WearFilter, string> = {
  // "Use clothes from: Everything" (alpha-11) — "Anything" read badly there.
  any: "Everything",
  work: "Work",
  non_work: "Not work",
};

/** The stylist's "the filter left this slot empty" line: "No work shoes yet". */
export function wearGapTitle(wear: Exclude<WearFilter, "any">, slots: string): string {
  return wear === "work" ? `No work ${slots} yet` : `No ${slots} for outside work yet`;
}

/**
 * What the stylist's "For" control needs: how many garments each filter
 * admits, and how many she has tagged Work only or Not for work herself. A
 * filter with none of its own tag behind it admits exactly what Anything does,
 * so its option is shown DISABLED rather than offered.
 */
export type WearCounts = Record<WearFilter, number> & {
  tagged: Record<Exclude<WearFilter, "any">, number>;
};

export function wearTypesFor(filter: WearFilter): readonly WearType[] | null {
  if (filter === "work") return ["work", "anytime"];
  if (filter === "non_work") return ["non_work", "anytime"];
  return null;
}

/**
 * How far the AI has got with a garment. Not to be confused with ITEM_STATUSES,
 * which is where the piece is in her life — a garment can be `owned` and still
 * be `pending`.
 */
export const LABEL_STATES = ["pending", "done", "failed"] as const;
export type LabelState = (typeof LABEL_STATES)[number];

/** Slots an outfit is assembled from. `accessory` may repeat; the others are single. */
export const OUTFIT_SLOTS = [
  "top",
  "bottom",
  "dress",
  "outerwear",
  "shoes",
  "bag",
  "accessory",
  "jewelry",
] as const;
export type OutfitSlot = (typeof OUTFIT_SLOTS)[number];

export const MULTI_SLOTS: ReadonlySet<OutfitSlot> = new Set(["accessory", "jewelry"]);

/**
 * How many pieces one slot may hold in a saved look (layer-01). Tops LAYER:
 * "vest over the black ribbed long sleeve" is two tops, and while `top` held
 * one, the stylist's second top was silently dropped while its styleNote kept
 * describing it — the try-on then invented a white long sleeve to match the
 * words. Three is a tee under a shirt under a vest. Every other single slot
 * stays at one; `MULTI_SLOTS` is unbounded in practice.
 *
 * `MULTI_SLOTS` is still what the builder uses to decide whether a pick
 * replaces or appends — this is the CEILING validation enforces, not a UI rule.
 */
export const TOP_LAYERS = 3;
export function slotLimit(slot: OutfitSlot): number {
  if (MULTI_SLOTS.has(slot)) return 24;
  return slot === "top" ? TOP_LAYERS : 1;
}

/** Which slot a catalogued item naturally fills. */
export const CATEGORY_TO_SLOT: Record<Category, OutfitSlot | null> = {
  top: "top",
  bottom: "bottom",
  dress: "dress",
  outerwear: "outerwear",
  shoes: "shoes",
  accessory: "accessory",
  bag: "bag",
  jewelry: "jewelry",
  activewear: "top",
  swimwear: "dress",
  sleepwear: "dress",
  underwear: null,
  other: "accessory",
};

/**
 * Open pieces worn OVER something else: a cardigan over a top or a dress
 * (layer-02). Dominik chose a "layer" marking over moving them to Outerwear,
 * which would muddle that filter and the stylist, so the CATEGORY STAYS `top`
 * and this only says how the piece is worn.
 *
 * READ OFF THE GARMENT, NOT STORED. The labeller already writes "cardigan" as
 * the subcategory, so every piece already in a closet is a layer today with no
 * re-read, and a wrong answer is corrected by editing the name or type she can
 * see rather than by one more control.
 *
 * "Vest" is not here on purpose: it is a tank top in one country and a gilet
 * in another. The lookahead is for a detail named after a layer, such as a
 * kimono-sleeve blouse or a cardigan-stitch jumper, which is an ordinary top.
 */
const LAYER_WORDS =
  /\b(?:cardigans?|cardis?|over-?shirts?|shackets?|shrugs?|boleros?|kimonos?|gilets?|waistcoats?|dusters?|open[- ]front)\b(?![- ](?:sleeved?|sleeves|stitch|style|collar|neck|neckline)\b)/i;

export function isLayer(item: { category: string; name: string; subcategory?: string | null }): boolean {
  if (CATEGORY_TO_SLOT[item.category as Category] !== "top") return false;
  return LAYER_WORDS.test(item.subcategory ?? "") || LAYER_WORDS.test(item.name);
}

/**
 * What the top slot holds after she picks `next` in the builder. A layer joins
 * the top it goes over; a top changes what is underneath and leaves the layer
 * on. Either one replaces its own kind, the way every single slot behaves.
 */
export function withTopPick<T extends { id: string; category: string; name: string; subcategory?: string | null }>(
  current: readonly T[],
  next: T,
): T[] {
  const others = current.filter((i) => i.id !== next.id);
  return isLayer(next)
    ? [...others.filter((i) => !isLayer(i)), next]
    : [next, ...others.filter((i) => isLayer(i))];
}

/**
 * The three things a body needs on it before a try-on picture is decent:
 * something on top, something on the legs, something on the feet. Try-on
 * (tryon-01) fills any of these a look lacks with a neutral basic — never
 * leaves skin where clothes should be.
 */
export const TRYON_CORE = ["top", "bottom", "shoes"] as const;
export type TryOnCore = (typeof TRYON_CORE)[number];

/**
 * Which of `TRYON_CORE` a look's pieces leave uncovered, read off
 * `CATEGORY_TO_SLOT` rather than a second list. A `dress` slot covers top AND
 * bottom. Outerwear covers NOTHING: a jacket with no top is a jacket over a
 * white tee, not a jacket on bare skin. An open layer (a cardigan) is the same.
 */
export function tryOnGaps(
  items: readonly { category: string; name: string; subcategory?: string | null }[],
): TryOnCore[] {
  const slots = new Set(items.filter((i) => !isLayer(i)).map((i) => CATEGORY_TO_SLOT[i.category as Category]));
  const covered: Record<TryOnCore, boolean> = {
    top: slots.has("top") || slots.has("dress"),
    bottom: slots.has("bottom") || slots.has("dress"),
    shoes: slots.has("shoes"),
  };
  return TRYON_CORE.filter((slot) => !covered[slot]);
}

/**
 * Every fit value the database will accept, across all categories.
 *
 * THIS LIST ONLY EVER GROWS. The four at the bottom were added when fit became
 * per-category; the original seven stay exactly as they were, so no label
 * already written to a garment becomes invalid. Removing one would silently
 * blank the fit on every piece carrying it.
 *
 * It is not the list any one form shows — see `CATEGORY_FITS`.
 */
export const FITS = [
  "slim",
  "tailored",
  "regular",
  "relaxed",
  "oversized",
  "cropped",
  "flowy",
  "skinny",
  "straight",
  "bootcut",
  "baggy",
] as const;
export type Fit = (typeof FITS)[number];

/**
 * `regular` is STORED and shown as "Normal".
 *
 * He named the trouser and t-shirt vocabularies himself and said "normal", not
 * "regular". Adding a second value meaning the same thing would put two
 * indistinguishable options in one dropdown and split the data behind them, so
 * the stored value is untouched and only the label moved.
 */
export const FIT_LABELS: Partial<Record<Fit, string>> = {
  regular: "Normal",
};

/**
 * Which fits a category actually offers. An EMPTY LIST means the garment has
 * no fit and the control does not render at all.
 *
 * Seven category-blind words was the bug: a bootcut jean and a flowy skirt both
 * came out "relaxed", and the form asked for the fit of a necklace. Dominik
 * dictated the two that matter — "anything for pants should be skinny, slim,
 * straight, boot cut, baggy... And for t-shirts... slim, normal, oversized" —
 * and those are written here as given rather than widened on his behalf.
 *
 * Categories he did not name keep the original seven, because narrowing a
 * vocabulary nobody asked about hides real choices for no reason.
 *
 * The SWEATER CASE IS DELIBERATELY ABSENT. He also asked for thin/normal/thick/
 * very thick on sweaters; that is `warmth`, which already exists end to end. A
 * second control for the same fact is the `style_for` trap by another road — a
 * field that influences nothing, which everyone assumes works.
 */
const GENERAL_FITS = ["slim", "tailored", "regular", "relaxed", "oversized", "cropped", "flowy"] as const;

export const CATEGORY_FITS: Record<Category, readonly Fit[]> = {
  top: ["slim", "regular", "oversized"],
  bottom: ["skinny", "slim", "straight", "bootcut", "baggy"],
  dress: GENERAL_FITS,
  outerwear: GENERAL_FITS,
  activewear: GENERAL_FITS,
  swimwear: GENERAL_FITS,
  sleepwear: GENERAL_FITS,
  other: GENERAL_FITS,
  // Nothing here has a fit. The form was asking for the cut of a necklace.
  shoes: [],
  accessory: [],
  bag: [],
  jewelry: [],
  underwear: [],
};

/**
 * Which categories are ASKED about warmth.
 *
 * "Jeans get warmth that doesn't make sense." Same defect as the fit control on
 * a necklace, one field over, and written with the fit table open — so it uses
 * the same shape deliberately: one pattern for per-category attributes, not two.
 *
 * His rule: "Sweater outerwear: warmth. Sweaters, shirts: fit (slim, baggy,
 * oversized). Jeans: skinny slim etc. Everything else: maybe warmth if you
 * want."
 *
 * `accessory` KEEPS it. A scarf is a garment whose entire purpose is warmth;
 * a belt showing the row is the jeans complaint pointing the other way, and of
 * the two a missing scarf warmth costs more.
 *
 * THIS GATES THE FORM ONLY. See `categoryAsksWarmth` for why it does not gate
 * the prompt or the stylist.
 */
export const CATEGORY_WARMTH: Record<Category, boolean> = {
  top: true,
  outerwear: true,
  dress: true,
  activewear: true,
  sleepwear: true,
  accessory: true,
  bottom: false,
  shoes: false,
  bag: false,
  jewelry: false,
  swimwear: false,
  underwear: false,
  other: false,
};

/**
 * Should the FORM offer a warmth control for this category?
 *
 * **Deliberately not symmetric with `fit`, and `warmth INTEGER NOT NULL DEFAULT
 * 3` is the whole reason.** Fit is nullable, so not asking about it stores
 * nothing and the stylist reads "unstated". Warmth cannot be absent: every row
 * has one, and a garment nobody asked about does not get silence, it gets a 3
 * that `serialiseItem` hands the stylist as "midweight (moderately warm)" —
 * indistinguishable from a real answer.
 *
 * So the vision pass still reads warmth on every garment and the stylist still
 * uses it. A photo-read value beats a column default, and "temperature requests
 * sort on the warmth numbers" is a measured fix that bottoms carry real signal
 * for — denim shorts against lined winter jeans is exactly the distinction it
 * needs for "warm, it is cold outside".
 *
 * What changes is that she is not asked to think about the warmth of her jeans.
 * The cost, stated plainly: a bottom's warmth is no longer correctable from the
 * form. That is the trade — an uncorrectable read on a field she was never
 * going to set, against a fake 3 on every pair of trousers in the closet.
 */
export function categoryAsksWarmth(category: Category): boolean {
  return CATEGORY_WARMTH[category];
}

/** Does this category have a fit at all? */
export function categoryHasFit(category: Category): boolean {
  return CATEGORY_FITS[category].length > 0;
}

/**
 * The options a form shows for a category, with the garment's CURRENT value
 * always included.
 *
 * Without that last part, narrowing a category's vocabulary would quietly drop
 * a fit somebody already chose: a top stored as "flowy" would open on a form
 * offering slim/normal/oversized, match none of them, and save back as blank.
 * A vocabulary change must never edit garments as a side-effect.
 */
export function fitOptions(category: Category, current?: string | null): readonly Fit[] {
  const base = CATEGORY_FITS[category];
  if (!current) return base;
  const fit = current as Fit;
  if (!FITS.includes(fit) || base.includes(fit)) return base;
  return [...base, fit];
}

/**
 * Drop a fit the category cannot have.
 *
 * The prompt tells the model which vocabulary applies, but a prompt rule is the
 * shape of instruction the shortfall bench measured it ignoring — so the gate
 * is also enforced where an analysis becomes a garment. Otherwise "slim"
 * lands on a bracelet and the form has no control to correct it with.
 */
export function fitForCategory(category: Category, fit: string | null | undefined): Fit | null {
  if (!fit) return null;
  if (!categoryHasFit(category)) return null;
  return FITS.includes(fit as Fit) ? (fit as Fit) : null;
}

/**
 * Closed colour vocabulary.
 *
 * Colour used to be free text straight from the vision pass, which produced
 * prose like "near-black navy" — unrenderable as a chip, impossible to dedupe,
 * and only correctable by typing on a phone. It is now a vocabulary like every
 * other attribute: the prompt is built from this list, the form renders it as
 * swatches, and validation normalises anything else onto it.
 *
 * `hex` is the canonical swatch — what the user sees and taps. The hex measured
 * from the garment's own pixels is stored alongside the name on the item, so
 * search and the outfit board keep the true colour.
 *
 * `swatch` overrides the circle's CSS background for entries no single hex can
 * represent. Keeping it here means the UI never special-cases a colour by name.
 */
export interface ColorEntry {
  readonly name: string;
  readonly hex: string;
  readonly swatch?: string;
}

const COLOR_LIST = [
  { name: "black", hex: "#1c1c1e" },
  { name: "charcoal", hex: "#3c4149" },
  { name: "grey", hex: "#9aa0a8" },
  { name: "white", hex: "#f6f5f2" },
  { name: "cream", hex: "#efe5d0" },
  { name: "beige", hex: "#d7c5a8" },
  { name: "tan", hex: "#c29a68" },
  { name: "brown", hex: "#6d4a30" },
  { name: "olive", hex: "#6b6e3c" },
  { name: "green", hex: "#2f7d4f" },
  { name: "light blue", hex: "#a2c8e6" },
  { name: "blue", hex: "#2f5fbf" },
  { name: "navy", hex: "#1f2a4a" },
  { name: "purple", hex: "#6b4a9c" },
  { name: "pink", hex: "#e79ab4" },
  { name: "red", hex: "#c1272d" },
  { name: "burgundy", hex: "#6e1c2e" },
  { name: "orange", hex: "#e2762b" },
  { name: "yellow", hex: "#e8c33b" },
  {
    name: "multicolour",
    hex: "#9b9b9b",
    swatch:
      "conic-gradient(#c1272d, #e2762b, #e8c33b, #2f7d4f, #2f5fbf, #6b4a9c, #e79ab4, #c1272d)",
  },
] as const satisfies readonly ColorEntry[];

export type ColorName = (typeof COLOR_LIST)[number]["name"];

/**
 * Widened so every entry has the optional `swatch`: the UI reads
 * `entry.swatch ?? entry.hex` without narrowing per literal.
 */
export const COLORS: readonly (ColorEntry & { name: ColorName })[] = COLOR_LIST;

/** Non-empty tuple so it can be spread straight into `z.enum()`. */
export const COLOR_NAMES = COLOR_LIST.map((c) => c.name) as [ColorName, ...ColorName[]];

const COLOR_BY_NAME = new Map<string, ColorEntry>(COLORS.map((c) => [c.name, c]));

export function isColorName(name: string): name is ColorName {
  return COLOR_BY_NAME.has(name);
}

/** The vocabulary entry for a name, or undefined if it is not in the vocabulary. */
export function colorEntry(name: string): ColorEntry | undefined {
  return COLOR_BY_NAME.get(name);
}

/** [r, g, b] for `#rgb` or `#rrggbb`; null for anything else. */
export function parseHex(hex: string): [number, number, number] | null {
  const raw = hex.trim().replace(/^#/, "");
  const full =
    raw.length === 3
      ? raw
          .split("")
          .map((c) => c + c)
          .join("")
      : raw;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

/**
 * Whether a tick drawn on this colour should be dark.
 * Rec. 709 luma — good enough to keep the checkmark legible on cream and white.
 */
export function isLightColor(hex: string): boolean {
  const rgb = parseHex(hex);
  if (!rgb) return true;
  const [r, g, b] = rgb;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.6;
}

/** sRGB hex to OKLab [L, a, b]. */
function oklab(hex: string): [number, number, number] | null {
  const rgb = parseHex(hex);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/**
 * Lightness is deliberately under-weighted against hue: a garment's colour name
 * follows its hue far more than its brightness, so "slate navy" #2c3a55 must
 * come out navy and not charcoal — which is what plain RGB distance gives, and
 * what the user's own closet actually contained.
 */
const LIGHTNESS_WEIGHT = 0.6;

/**
 * The vocabulary entry closest to a measured hex, in OKLab.
 * This is the fallback for a name the vocabulary and the alias table both miss:
 * it lets an item catalogued before the vocabulary existed ("near-black navy",
 * #21304f) land on a real swatch instead of vanishing from the form.
 * `multicolour` is excluded — it describes a garment, not a pixel.
 */
export function nearestColorName(hex: string): ColorName {
  const target = oklab(hex);
  if (!target) return "grey";
  let best: ColorName = "grey";
  let bestDistance = Infinity;
  for (const entry of COLORS) {
    if (entry.name === "multicolour") continue;
    const lab = oklab(entry.hex);
    if (!lab) continue;
    const d =
      (LIGHTNESS_WEIGHT * (lab[0] - target[0])) ** 2 +
      (lab[1] - target[1]) ** 2 +
      (lab[2] - target[2]) ** 2;
    if (d < bestDistance) {
      bestDistance = d;
      best = entry.name;
    }
  }
  return best;
}

/**
 * Anything that was stored as a colour, mapped onto the vocabulary: an exact
 * name wins, then a loose spelling ("light-blue", "Navy"), then the nearest
 * swatch to the measured hex. Never throws, never returns a name the form
 * cannot render.
 */
export function normalizeColorName(name: string, hex?: string): ColorName {
  const trimmed = name.trim();
  if (isColorName(trimmed)) return trimmed;
  const loose = trimmed.toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ");
  if (isColorName(loose)) return loose;
  const alias = COLOR_ALIASES[loose];
  if (alias) return alias;
  return hex ? nearestColorName(hex) : "grey";
}

/**
 * Spellings the vocabulary does not carry but people and models do. Only
 * exact-word synonyms live here — a shade like "dusty rose" is deliberately
 * left to the hex, which knows more than the word does.
 */
const COLOR_ALIASES: Record<string, ColorName> = {
  gray: "grey",
  "off-white": "white",
  "off white": "white",
  ivory: "cream",
  camel: "tan",
  khaki: "beige",
  maroon: "burgundy",
  wine: "burgundy",
  forest: "green",
  "forest green": "green",
  sage: "green",
  teal: "green",
  mint: "green",
  mustard: "yellow",
  denim: "blue",
  rust: "brown",
  taupe: "beige",
  stone: "beige",
  blush: "pink",
  "dusty rose": "pink",
  terracotta: "orange",
  violet: "purple",
  lilac: "purple",
  "sky blue": "light blue",
  "light-blue": "light blue",
  "dark blue": "navy",
  multicolor: "multicolour",
  multicoloured: "multicolour",
  multicolored: "multicolour",
  patterned: "multicolour",
};

/** Collapse repeats, first mention wins — it carries the dominant measured hex. */
export function dedupeColors<T extends { name: string }>(colors: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const color of colors) {
    if (seen.has(color.name)) continue;
    seen.add(color.name);
    out.push(color);
  }
  return out;
}
