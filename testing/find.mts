/**
 * Finding a garment (find-01): search, the wrong-category check, the filter.
 * No server, no key, no database.
 *
 *   npx tsx testing/find.mts
 */
import { categoryDoubt, guardCategory, slotsForItem } from "../src/lib/items/category-check";
import { filterFromQuery, filterToQuery, NO_FILTER, passesFilter } from "../src/lib/items/filter";
import { searchItems, type Searchable } from "../src/lib/items/search";
import type { Category } from "../src/lib/taxonomy";

let failed = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : ` — ${JSON.stringify(detail)}`}`);
  if (!ok) failed++;
};

const g = (name: string, category: Category, more: Partial<Searchable> = {}): Searchable => ({ name, category, ...more });
const closet: Searchable[] = [
  g("Green silk wrap dress", "dress", { brand: "Marlowe Finch", colors: [{ name: "green" }], seasons: ["summer"] }),
  g("Marlow Finch linen dress", "dress", { colors: [{ name: "white" }], material: "linen" }),
  g("Oatmeal crewneck sweater", "top", { colors: [{ name: "beige" }] }),
  g("Black sandals", "accessory", { colors: [{ name: "black" }] }),
  g("White T-shirt", "top", { colors: [{ name: "white" }] }),
  g("Grey bootcut jeans", "bottom", { fit: "baggy", colors: [{ name: "grey" }] }),
  g("Navy blazer", "outerwear", { styleDescription: "Lifts plain jeans and a white tee.", colors: [{ name: "navy" }] }),
  g("Tan leather tote", "bag", { colors: [{ name: "tan" }] }),
  g("White canvas sneakers", "shoes", { notes: "holiday", colors: [{ name: "white" }] }),
];
const find = (q: string) => searchItems(closet, q).items.map((i) => i.name);
const finds = (q: string, ...names: string[]) => check(`"${q}" finds ${names.join(" + ") || "nothing"}`, JSON.stringify(find(q).sort()) === JSON.stringify([...names].sort()), find(q));

finds("dresses", "Green silk wrap dress", "Marlow Finch linen dress");
finds("dresse", "Green silk wrap dress", "Marlow Finch linen dress");
finds("jumper", "Oatmeal crewneck sweater");
finds("trainers", "White canvas sneakers");
finds("purse", "Tan leather tote");
finds("gray", "Grey bootcut jeans");
finds("tshirt", "White T-shirt");
finds("tee", "White T-shirt");
finds("shoes", "Black sandals", "White canvas sneakers");
finds("bag", "Tan leather tote"); // and not the baggy jeans
finds("jeans", "Grey bootcut jeans"); // and not the blazer that goes with them
finds("lifts", "Navy blazer"); // the prose is still searchable when nothing else is
finds("holiday", "White canvas sneakers"); // her own notes
finds("skirt"); // one letter from "shirt", and a different garment
finds("a white dress", "Marlow Finch linen dress");
finds("marlowe", "Green silk wrap dress"); // seven letters: an exact hit wins outright
finds("sandels", "Black sandals");
check("a respelling says it is one", searchItems(closet, "sandels").close);
check("an exact hit does not", !searchItems(closet, "sandals").close);
check("a brand spelled two ways finds both",
  searchItems([g("Harringtons coat", "outerwear"), g("Coat", "outerwear", { brand: "Harrington" })], "harrington").items.length === 2 &&
  searchItems([g("Kellerman dress", "dress"), g("Dress", "dress", { brand: "Kellermann" })], "kellermann").items.length === 2);
check("punctuation is not a crash", searchItems(closet, '"(*').items.length === closet.length);

const doubt = (name: string, category: Category, subcategory: string | null = null, brand: string | null = null) =>
  categoryDoubt({ name, category, subcategory, brand });
const sure = (name: string, from: Category, to: Category, sub: string | null = null) => {
  const d = doubt(name, from, sub);
  check(`${name} (${from}) moves to ${to}`, d?.to === to && d.sure, d);
};
const fine = (name: string, category: Category, sub: string | null = null, brand: string | null = null) => {
  const d = doubt(name, category, sub, brand);
  check(`${name} (${category}) is left alone`, d === null, d);
};
sure("Black sandals", "accessory", "shoes");
sure("Green wrap dress", "other", "dress");
sure("Grey running shoes", "activewear", "shoes");
sure("Gold hoop earrings", "accessory", "jewelry");
sure("Black dress shoes", "dress", "shoes", "derby");
sure("Tan strappy pair", "other", "shoes", "heeled sandal");
fine("Blue shirt dress", "dress");
fine("Oxford dress shirt", "top", "dress shirt");
fine("Black running shorts", "activewear");
fine("Silk slip dress", "sleepwear");
fine("Grey wool cardigan", "top");
fine("Grey wool cardigan", "outerwear", "sweater");
fine("Knitted sweater vest", "outerwear");
fine("Red dress with belt", "dress");
fine("Short sleeve top", "top");
fine("Bootcut jeans", "bottom");
fine("Quilted jacket", "outerwear", null, "Boot & Belt");
fine("Black jumpsuit", "dress");
{
  const d = doubt("Shirt jacket", "top", "overshirt");
  check("a shirt jacket is a question, not a move", d?.to === "outerwear" && !d.sure, d);
}
{
  const d = doubt("Black evening boots", "bag", "clutch");
  check("name and type contradicting each other is a question", d?.sure === false, d);
}
const settled = { name: "Black sandals", category: "accessory", subcategory: null, brand: null, categorySettled: 1 };
check("a category she settled is never questioned", categoryDoubt(settled) === null);
check("...nor moved", guardCategory(settled).from === null && guardCategory(settled).category === "accessory");
check("a move remembers where from", guardCategory({ ...settled, categorySettled: 0 }).from === "accessory");
check("a misfiled piece is offered in both slots", slotsForItem({ ...settled, categorySettled: 0 }).join() === "shoes,accessory");

const shoe = { colors: [{ name: "black" }], seasons: ["summer"], wearType: "non_work" };
check("colour and season both have to fit",
  passesFilter(shoe, { ...NO_FILTER, colors: ["black"], seasons: ["summer"] }) &&
  !passesFilter(shoe, { ...NO_FILTER, colors: ["black"], seasons: ["winter"] }) &&
  !passesFilter(shoe, { ...NO_FILTER, colors: ["red"], seasons: ["summer"] }));
check("a piece nobody gave a season is not hidden", passesFilter({ ...shoe, seasons: [] }, { ...NO_FILTER, seasons: ["winter"] }));
check("Not work leaves out Work only", !passesFilter({ ...shoe, wearType: "work" }, { ...NO_FILTER, wear: "non_work" }));
check("Anytime is in both", ["work", "non_work"].every((w) => passesFilter({ ...shoe, wearType: "anytime" }, { ...NO_FILTER, wear: w as "work" })));
const f = { colors: ["light blue" as const, "navy" as const], seasons: ["fall" as const], wear: "work" as const };
check("the filter survives the URL", JSON.stringify(filterFromQuery(filterToQuery(f))) === JSON.stringify(f));
check("junk in the URL is no filter", JSON.stringify(filterFromQuery({ colour: "x", season: "y", for: "z" })) === JSON.stringify(NO_FILTER));

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall passed");
