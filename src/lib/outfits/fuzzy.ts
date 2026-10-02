/**
 * Typo-tolerant matching for the outfits beta's search. CLIENT-SAFE: imports
 * nothing, so the search runs in the browser over the looks already on screen.
 *
 * No model, on purpose. "zadg" → Zadig & Voltaire is a spelling problem, and a
 * spelling problem has a cheap, explainable answer: compare words, allow a
 * small number of edits, and say what matched.
 *
 * THE RULES, and why each is there:
 *
 * - Words, not whole strings. "zadg" is compared with "zadig" and with
 *   "voltaire", never with "zadig voltaire" — a long target would make any
 *   short query look like a small edit away from something.
 * - The edit allowance grows with the word: three letters or fewer must match
 *   exactly (or as a prefix), four or five letters may be one edit off, six
 *   or more two. "top" must not find "tip", and "cat" must not find "coat".
 * - A fuzzy match must share the FIRST letter. People mistype the middle of a
 *   word, rarely the start, and without this "silk" finds "milk" and "red"
 *   finds "bed" one rule up.
 * - Transpositions count as one edit (Damerau, the optimal-string-alignment
 *   form), because "zaidg" is the same slip as "zadig" with two keys swapped.
 * - A query word may be the START of a target word ("volt" → Voltaire), with
 *   the same edit allowance against an equally long start.
 */

/** Lowercase, accents off ("Sézane" → "sezane"), and anything not a letter or
 *  digit becomes a space. "&" is dropped rather than spelled out. */
export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function words(text: string): string[] {
  const n = normalize(text);
  return n ? n.split(" ") : [];
}

/** Optimal-string-alignment distance: insert, delete, substitute, swap. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const rows = a.length + 1;
  const cols = b.length + 1;
  const d: number[][] = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
  for (let i = 0; i < rows; i++) d[i][0] = i;
  for (let j = 0; j < cols; j++) d[0][j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

/** How many edits a query word of this length may be off by. */
export function allowance(length: number): number {
  if (length <= 3) return 0;
  if (length <= 5) return 1;
  return 2;
}

/**
 * How well one query word matches one target word, 0 (no) to 1 (exact).
 * Exact 1; the start of the word 0.9; a typo of the whole word or of its
 * start 0.75 for one edit, 0.6 for two.
 */
export function wordScore(query: string, target: string): number {
  if (!query || !target) return 0;
  if (query === target) return 1;
  if (target.startsWith(query)) return 0.9;

  const max = allowance(query.length);
  if (max === 0 || query[0] !== target[0]) return 0;

  let best = Infinity;
  // The whole word, and starts of it one shorter to one longer than the query.
  best = Math.min(best, editDistance(query, target));
  for (let len = query.length - 1; len <= query.length + 1; len++) {
    if (len < 1 || len >= target.length) continue;
    best = Math.min(best, editDistance(query, target.slice(0, len)));
  }
  if (best > max) return 0;
  return best === 0 ? 0.9 : best === 1 ? 0.75 : 0.6;
}

/**
 * Every query word must match some word of the text. The score is the
 * weakest of those matches, so one good word cannot carry a bad one. 0 is no
 * match.
 */
export function textScore(query: string, text: string): number {
  const qs = words(query);
  const ts = words(text);
  if (!qs.length || !ts.length) return 0;
  let weakest = 1;
  for (const q of qs) {
    let best = 0;
    for (const t of ts) best = Math.max(best, wordScore(q, t));
    if (best === 0) return 0;
    weakest = Math.min(weakest, best);
  }
  return weakest;
}

/** A literal, case- and accent-insensitive substring test: "search exactly". */
export function exactMatch(query: string, text: string): boolean {
  const q = normalize(query);
  return q.length > 0 && normalize(text).includes(q);
}

/**
 * The brand a query most likely means, or null.
 *
 * Only for queries of three letters or more: "co" is the start of COS and of
 * half the closet, and turning it into a brand filter would be a guess. Every
 * query word has to land on a word of the brand, and the best-scoring brand
 * wins; ties go to the brand listed first (the caller lists by use).
 */
export function resolveBrand(query: string, brands: readonly string[]): string | null {
  if (normalize(query).replace(/ /g, "").length < 3) return null;
  let best: string | null = null;
  let bestScore = 0;
  for (const brand of brands) {
    const score = textScore(query, brand);
    if (score > bestScore) {
      best = brand;
      bestScore = score;
    }
  }
  return best;
}
