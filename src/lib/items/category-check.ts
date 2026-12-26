/**
 * Does a garment's NAME agree with where it is filed? CLIENT-SAFE.
 *
 * A piece in the wrong category is not merely mislabelled, it is missing: the
 * builder's Shoes slot shows shoes, so a pair of sandals filed under
 * Accessories is a pair she does not own. The model wrote both the name and
 * the category, and when they contradict each other the name is nearly always
 * the one that is right.
 *
 * NO MODEL. Only the garment noun counts, and it is the LAST one before any
 * "with": a shirt dress is a dress, dress shoes are shoes, a dress with a belt
 * is a dress.
 *
 * Two strengths, because they are acted on differently:
 *   sure      moved as the label lands, with an undo (`guardCategory`)
 *   not sure  only ever a question on the garment's own page
 */
import { CATEGORY_TO_SLOT, type Category, type OutfitSlot } from "@/lib/taxonomy";
import { garmentWords, stem } from "./words";

/**
 * null = a garment noun we refuse to judge by. A cardigan, vest or overshirt is
 * worn as a top AND as a layer; a jumpsuit is a dress to one person and
 * trousers to another. Listing them matters: "sweater vest" must not be read
 * as "sweater".
 */
const NOUNS: Record<string, Category | null> = {};
const nouns = (category: Category | null, list: string) => {
  for (const w of list.split(" ")) NOUNS[stem(w)] = category;
};
nouns(
  "shoes",
  "shoe sandal heel boot bootie sneaker trainer loafer pump mule slipper espadrille stiletto clog brogue moccasin",
);
nouns("dress", "dress gown sundress minidress");
nouns("bottom", "jeans trouser pant skirt miniskirt chino culotte");
nouns("bag", "bag handbag purse tote clutch backpack");
nouns("jewelry", "necklace earring bracelet brooch pendant ring");
nouns("accessory", "scarf belt hat glove beanie sunglasses");
nouns("top", "shirt tshirt tee blouse sweater jumper pullover sweatshirt hoodie turtleneck");
nouns("outerwear", "coat jacket blazer parka raincoat");
nouns("swimwear", "swimsuit bikini");
nouns("sleepwear", "nightgown pyjama pajama");
nouns(
  null,
  "cardigan vest waistcoat gilet overshirt shacket shrug kimono poncho cape jumpsuit romper playsuit kaftan " +
    "legging tight sock robe bra bralette top cami camisole tank bodysuit cap tie suit set trench",
);

/** Which category a phrase names: `null` for a noun we will not judge by,
 *  undefined when it names no garment at all. */
function named(text: string | null, brand: string | null): Category | null | undefined {
  if (!text) return undefined;
  const brandWords = new Set(garmentWords(brand ?? ""));
  const head = text.toLowerCase().split(/\b(?:with|for|over|and)\b|[(,]|\s-\s/)[0];
  let found: Category | null | undefined;
  for (const word of garmentWords(head)) {
    if (brandWords.has(word)) continue;
    // Only the plural is a garment: "short dress", "short sleeves".
    if (word === "shorts") found = "bottom";
    else if (Object.hasOwn(NOUNS, stem(word))) found = NOUNS[stem(word)];
  }
  return found;
}

/** True for a word that names a garment, so search never treats it as a typo. */
export function isGarmentWord(word: string): boolean {
  return word === "shorts" || Object.hasOwn(NOUNS, stem(word));
}

export interface CategoryCheckInput {
  name: string;
  subcategory: string | null;
  brand: string | null;
  category: string;
  categorySettled?: number;
}

export interface CategoryDoubt {
  to: Category;
  sure: boolean;
}

/**
 * Categories defined by the OCCASION, not the shape: running shorts, a slip
 * for sleeping in. A top or a dress in one of these is where it belongs.
 */
const BY_OCCASION: ReadonlySet<string> = new Set(["activewear", "swimwear", "sleepwear", "underwear"]);
const BY_SHAPE: ReadonlySet<Category> = new Set(["top", "bottom", "dress", "outerwear", "accessory"]);

/** Where the garment probably belongs, or null when there is nothing to say. */
export function categoryDoubt(item: CategoryCheckInput): CategoryDoubt | null {
  if (item.categorySettled) return null;
  const byName = named(item.name, item.brand);
  const byType = named(item.subcategory, item.brand);
  // "Wool cardigan" is not answered by its type saying "sweater".
  if (byName === null) return null;
  const to = byName ?? byType;
  if (!to || to === item.category) return null;
  if (BY_OCCASION.has(item.category) && BY_SHAPE.has(to)) return null;
  // The other way round is a real question ("bikini" filed under Tops), but a
  // shirt jacket or a pyjama shirt is not something to be sure about.
  const agree = byName !== undefined && byName === byType;
  const contradicted = Boolean(byName && byType) && !agree;
  const closeCall =
    (to === "outerwear" && item.category === "top") ||
    (to === "top" && item.category === "outerwear") ||
    BY_OCCASION.has(to);
  return { to, sure: !contradicted && (agree || !closeCall) };
}

/**
 * The category a fresh label is stored under. `from` is set only when the app
 * moved it, and is what the undo goes back to.
 */
export function guardCategory(item: CategoryCheckInput): { category: Category; from: Category | null } {
  const doubt = categoryDoubt(item);
  if (!doubt?.sure) return { category: item.category as Category, from: null };
  return { category: doubt.to, from: item.category as Category };
}

/**
 * Every slot a garment may be picked for, the likeliest first. A piece whose
 * name plainly says otherwise is offered in BOTH, so a wrong label costs her a
 * wrong caption rather than the garment.
 */
export function slotsForItem(item: CategoryCheckInput): OutfitSlot[] {
  const filed = CATEGORY_TO_SLOT[item.category as Category];
  const doubt = categoryDoubt(item);
  const likely = doubt?.sure ? CATEGORY_TO_SLOT[doubt.to] : null;
  return [likely, filed].filter((s, i, all): s is OutfitSlot => Boolean(s) && all.indexOf(s) === i);
}
