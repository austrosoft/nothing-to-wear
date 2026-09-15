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
