/**
 * How the closet reads a word. CLIENT-SAFE: imports nothing but `fuzzy`.
 *
 * Shared by search (`search.ts`) and the wrong-category check
 * (`category-check.ts`), so "sandals" means the same thing to both.
 */
import { words } from "@/lib/outfits/fuzzy";

/**
 * Plural to singular, and only that. Applied to BOTH sides, so an odd stem
 * ("hoody") is harmless as long as it is the same odd stem twice.
 */
export function stem(word: string): string {
  if (word === "scarves") return "scarf";
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && word.endsWith("ie")) return `${word.slice(0, -2)}y`;
  if (/(ss|x|z|ch|sh)es$/.test(word)) return word.slice(0, -2);
  // "dresse" is "dresses" one keystroke early.
  if (word.endsWith("sse")) return word.slice(0, -1);
  if (word.length > 3 && word.endsWith("s") && !/(ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}

/**
 * Words that mean the same garment. One group a line; add to a group or add a
 * line. Written in the singular, because both sides are stemmed first.
 */
const SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ["jumper", "sweater", "pullover"],
  ["trouser", "pant", "slack"],
  ["sneaker", "trainer"],
  ["bag", "handbag", "purse"],
  ["tee", "tshirt"],
  ["swimsuit", "swimwear"],
  ["jewelry", "jewellery"],
  ["grey", "gray"],
  ["multicolour", "multicolor"],
  ["fall", "autumn"],
  ["pyjama", "pajama"],
  ["cardigan", "cardy"],
];

const SYNONYMS = new Map<string, readonly string[]>(
  SYNONYM_GROUPS.flatMap((group) => group.map((w) => [stem(w), group.map(stem)] as const)),
);

/** The word itself, stemmed, first; then everything that means the same. */
export function meanings(word: string): readonly string[] {
  const s = stem(word);
  return [s, ...(SYNONYMS.get(s) ?? []).filter((w) => w !== s)];
}

export function hasSynonyms(word: string): boolean {
  return SYNONYMS.has(stem(word));
}

/** "T-shirt" is one word that punctuation splits in two. */
function joinTshirt(list: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < list.length; i++) {
    if (list[i] === "t" && /^shirts?$/.test(list[i + 1] ?? "")) {
      out.push("tshirt");
      i++;
    } else out.push(list[i]);
  }
  return out;
}

export function garmentWords(text: string): string[] {
  return joinTshirt(words(text));
}
