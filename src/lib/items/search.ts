/**
 * Finding a garment by typing. CLIENT-SAFE, so the picker searches the closet
 * it already holds and answers on the keystroke; the closet page and
 * `/api/items?q=` run the same function on the server.
 *
 * It replaced SQLite full-text search (migration 002), which matched the start
 * of a word and nothing else: "dresses" found no dress, "jumper" no sweater,
 * and one wrong letter in a brand found an empty closet. A closet is a few
 * hundred garments, so reading all of them costs a few milliseconds.
 *
 * THREE PASSES, and the first that finds anything is the answer:
 *
 *   1. what the garment IS — name, type, brand, colour, fabric, her own notes
 *   2. the styling prose too. Kept apart because it talks about OTHER clothes:
 *      a blazer that "lifts plain jeans" is not an answer to "jeans"
 *   3. spelling, on pass 1's words. The caller is told (`close`) and says so
 *
 * Every word typed must match something, in every pass.
 */
import { editDistance, wordScore } from "@/lib/outfits/fuzzy";
import { CATEGORY_LABELS, COLOR_NAMES, SEASONS, type Category } from "@/lib/taxonomy";
import { categoryDoubt, isGarmentWord } from "./category-check";
import { garmentWords, hasSynonyms, meanings, stem } from "./words";

export interface Searchable {
  name: string;
  category?: string;
  categorySettled?: number;
  subcategory?: string | null;
  brand?: string | null;
  colors?: readonly { name: string }[];
  seasons?: readonly string[];
  material?: string | null;
  pattern?: string | null;
  fit?: string | null;
  size?: string | null;
  notes?: string | null;
  styleDescription?: string | null;
}

export interface SearchResult<T> {
  items: T[];
  /** True when nothing matched as typed and these are the nearest spellings. */
  close: boolean;
}

interface Doc {
  name: string[];
  facts: string[];
  prose: string[];
}

/** Said in a request, never on a label: "a dress for summer". */
const FILLER = new Set(["a", "an", "and", "the", "my", "for", "with", "in", "of", "to"]);

const COLOUR_WORDS = new Set(COLOR_NAMES.flatMap((c) => c.split(" ")));

/** A real word of this closet's language, so never a typo of another one:
 *  "skirt" is one letter from "shirt" and must not find one. */
function known(word: string): boolean {
  return (
    isGarmentWord(word) ||
    hasSynonyms(word) ||
    COLOUR_WORDS.has(word) ||
    (SEASONS as readonly string[]).includes(word)
  );
}

const docs = new WeakMap<object, Doc>();

function docOf(item: Searchable): Doc {
  const cached = docs.get(item);
  if (cached) return cached;
  const doubt = item.category
    ? categoryDoubt({
        name: item.name,
        subcategory: item.subcategory ?? null,
        brand: item.brand ?? null,
        category: item.category,
        categorySettled: item.categorySettled,
      })
    : null;
  const doc: Doc = {
    name: garmentWords(item.name),
    facts: garmentWords(
      [
        item.category ? CATEGORY_LABELS[item.category as Category] : null,
        doubt?.sure ? CATEGORY_LABELS[doubt.to] : null,
        item.subcategory,
        item.brand,
        item.material,
        item.pattern,
        item.fit,
        item.size,
        ...(item.colors ?? []).map((c) => c.name),
        ...(item.seasons ?? []),
        item.notes,
      ]
        .filter(Boolean)
        .join(" "),
    ),
    prose: garmentWords(item.styleDescription ?? ""),
  };
  docs.set(item, doc);
  return doc;
}

/** 0 (no) to 1. `spelling` also allows a typo. */
function match(query: string, target: string, spelling: boolean): number {
  const t = stem(target);
  const alternatives = meanings(query);
  if (alternatives[0] === t || query === target) return 1;
  if (alternatives.includes(t)) return 0.95;
  // A finished word is not the start of a longer one: "bag" is not "baggy".
  if (known(query)) return 0;
  if (target.startsWith(query) || t.startsWith(alternatives[0])) return 0.9;
  // One slip in a long word is the same word, even when other pieces match it
  // exactly: a brand is often spelled two ways in one closet.
  if (query.length >= 8 && target.length >= 8 && query[0] === target[0] && editDistance(query, target) === 1)
    return 0.7;
  return spelling ? wordScore(query, target) * 0.6 : 0;
}

function score(query: string[], doc: Doc, pass: "facts" | "prose" | "spelling"): number {
  let total = 0;
  for (const q of query) {
    let best = 0;
    const consider = (list: string[], weight: number) => {
      for (const t of list) best = Math.max(best, match(q, t, pass === "spelling") * weight);
    };
    consider(doc.name, 1);
    consider(doc.facts, 0.9);
    if (pass === "prose") consider(doc.prose, 0.4);
    if (best === 0) return 0;
    total += best;
  }
  return total;
}

/** Best first; equal scores keep the order they came in (newest first). */
export function searchItems<T extends Searchable>(items: readonly T[], query: string): SearchResult<T> {
  const typed = garmentWords(query);
  const useful = typed.filter((w) => !FILLER.has(w));
  const q = useful.length ? useful : typed;
  if (!q.length) return { items: [...items], close: false };

  for (const pass of ["facts", "prose", "spelling"] as const) {
    const hits = items
      .map((item) => ({ item, s: score(q, docOf(item), pass) }))
      .filter((h) => h.s > 0)
      .sort((a, b) => b.s - a.s);
    if (hits.length) return { items: hits.map((h) => h.item), close: pass === "spelling" };
  }
  return { items: [], close: false };
}
