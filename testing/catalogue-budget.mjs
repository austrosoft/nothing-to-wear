/**
 * What the model is actually handed for each garment's description.
 *
 * This exists because of a bug that looked like the stylist being lazy. The
 * description budget was a flat 260 characters per garment; a real closet of
 * seven pieces has descriptions of 318-501 characters, so every one was cut,
 * and one of them was cut in the middle of a two-sided sentence:
 *
 *   "...so it lifts plain jeans and a white tee as easily as it sharpens a
 *    slip dress or tailored trousers."
 *
 * The clip landed at "so it lifts plain j", which does not lose the advice —
 * it INVERTS it, leaving only the half that recommends the blazer with jeans.
 * The stylist then put the blazer with jeans in every look.
 *
 * No network, no API key, no database: this reads the real `clip` and
 * `descriptionAllowance` out of src/lib/ai/stylist.ts, strips the type
 * annotations, and runs them. Testing a copy would prove nothing.
 *
 *   node testing/catalogue-budget.mjs
 */
import { readFileSync } from "node:fs";

const SRC = "src/lib/ai/stylist.ts";
const src = readFileSync(SRC, "utf8");

function lift(name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`${SRC} no longer defines ${name}()`);
  let depth = 0;
  let i = src.indexOf("{", start);
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) break;
  }
  return src.slice(start, i + 1).replace(/: (number|string)\b/g, "");
}

const consts = [...src.matchAll(/^const ([A-Z_]+) = ([\d_]+);$/gm)]
  .map(([, k, v]) => `const ${k} = ${v};`)
  .join("\n");

const { clip, descriptionAllowance } = await import(
  `data:text/javascript,${encodeURIComponent(
    `${consts}\n${lift("clip")}\n${lift("descriptionAllowance")}\nexport { clip, descriptionAllowance };`,
  )}`
);

let failures = 0;
const check = (label, ok, detail) => {
  console.log(
    `${ok ? "  ok  " : "  FAIL"}  ${label}${detail ? `\n          ${detail}` : ""}`,
  );
  if (!ok) failures++;
};

/* His real closet: 7 garments, descriptions 318-501 characters, measured from
 * production. The text below is a stand-in of the same shape — his own is 463
 * characters and the old cap landed it on "so it lifts plain j", this one is
 * shorter so it lands a few words earlier. The failure is the same one. */
const BLAZER =
  "A cropped black blazer in a heavy cotton twill with silver stud detailing along the " +
  "lapels and shoulders, cut close through the body with a single-button fasten. The " +
  "rhinestone winged-heart motif across the back gives it rock-and-roll attitude, so it " +
  "lifts plain jeans and a white tee as easily as it sharpens a slip dress or tailored " +
  "trousers.";

console.log(`blazer description: ${BLAZER.length} chars\n`);
console.log("a seven-garment closet");

const small = descriptionAllowance(7);
check(
  "allowance is the whole description, not 260",
  small >= BLAZER.length,
  `allowance ${small}`,
);
const sent = clip(BLAZER, small);
check(
  "the sentence survives whole",
  sent.includes("sharpens a slip dress or tailored trousers"),
);
check("nothing was cut", !sent.endsWith("…"));

console.log("\na full catalogue");

const full = descriptionAllowance(120);
check(
  "floors at the old 260, so the token ceiling does not move",
  full === 260,
  `allowance ${full}`,
);
const cut = clip(BLAZER, full);
check("something had to go", cut.length <= full);
check(
  "but not mid-word",
  !/\s\S{1,3}…$/.test(cut) && !/[a-z]…$/.test(cut.replace(/\.\s*…$/, "")),
  cut.slice(-48),
);
check(
  "it ends at a sentence, not inside one",
  cut.endsWith(".") || cut.endsWith("…"),
  cut.slice(-48),
);
check(
  "and never keeps half of a two-sided sentence",
  !(cut.includes("lifts plain jeans") && !cut.includes("sharpens")),
  cut.slice(-64),
);

/* The control. An assertion that cannot fail is not a test, so this is the
 * shipped bug, reproduced: the flat 260 cap with the old naive slice. If this
 * arm ever stops inverting the sentence, the checks above are measuring
 * nothing. */
console.log("\nthe old behaviour, kept as a control");

const oldClip = (text, max) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
};
const was = oldClip(BLAZER, 260);
check("it cut inside a word", /[a-z]…$/.test(was), was.slice(-40));
check(
  "keeping the half that recommends it with jeans",
  was.includes("so it lifts"),
);
check(
  "and dropping the half about dresses and trousers",
  !was.includes("sharpens"),
);

console.log("\nedge cases");
check(
  "an empty catalogue does not divide by zero",
  descriptionAllowance(0) === 260,
);
check(
  "short text is returned untouched",
  clip("Navy crewneck.", 260) === "Navy crewneck.",
);
check("whitespace is still flattened", clip("a\n\n  b", 260) === "a b");

/* ---------------------------------------------------------------- *
 * What the stylist is actually told about a garment
 * ---------------------------------------------------------------- */

/*
 * `serialiseItem` is the ONLY thing the stylist reads about a piece, so a
 * field missing from it is a field the app collects and never uses. `fit` was
 * exactly that: the vision pass writes it on every photo, the column stores
 * it, the repo carries it, and the catalogue line left it out — so outfits
 * were assembled blind to silhouette while the model that judged it sat one
 * table over.
 *
 * Read off the real source rather than by running it, because the function
 * closes over the taxonomy's label maps. That is weaker than executing it and
 * it is the right weak check: what is being guarded is that a FIELD IS
 * MENTIONED AT ALL, which is a thing source can answer.
 */
console.log("\nthe catalogue line");
const line = src.slice(src.indexOf("function serialiseItem("));
const body = line.slice(0, line.indexOf("\n}"));

for (const field of [
  "item.category",
  "item.fit",
  "item.warmth",
  "item.formality",
]) {
  check(
    `the stylist is told ${field.replace("item.", "")}`,
    body.includes(field),
  );
}
check(
  "an unset fit is not guessed at",
  /item\.fit \?\? "unstated"/.test(body),
  "most garments predate the field; defaulting to 'regular' reads our default back as her wardrobe",
);

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
