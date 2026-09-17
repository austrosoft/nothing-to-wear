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

/** 1 = hot weather only, 5 = deep winter. */
export const WARMTH_LABELS: Record<number, string> = {
  1: "Very light",
  2: "Light",
  3: "Medium",
  4: "Warm",
  5: "Very warm",
};

export const ITEM_STATUSES = ["owned", "laundry", "stored", "wishlist", "archived"] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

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

export const FITS = [
  "slim",
  "tailored",
  "regular",
  "relaxed",
  "oversized",
  "cropped",
  "flowy",
] as const;
export type Fit = (typeof FITS)[number];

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
