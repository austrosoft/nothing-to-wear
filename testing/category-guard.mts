/**
 * A wrong category is corrected as the label lands, and her answer is final
 * (find-01). Own data directory, no server, no key.
 *
 *   npx tsx testing/category-guard.mts
 */
import { rmSync } from "node:fs";

const DIR = "/tmp/clother-category-guard";
rmSync(DIR, { recursive: true, force: true });
process.env.CLOTHER_DATA_DIR = DIR;
process.env.CLOTHER_ACCOUNT = "main";

const { applyLabel, createItem, getItem, listItems, settleCategory, updateItem } = await import(
  "@/lib/items/repo"
);
const { getDb } = await import("@/lib/db");
const t = await import("@/lib/db/schema");
const { eq } = await import("drizzle-orm");

let failed = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${ok ? "" : ` — ${JSON.stringify(detail)}`}`);
  if (!ok) failed++;
};
const label = (over: Record<string, unknown>) =>
  ({
    name: "Black sandals", category: "accessory", subcategory: "flat sandal", brand: null, colors: [],
    pattern: "solid", material: "leather", formality: 2, warmth: 1, seasons: ["summer"], fit: "regular",
    size: null, care: null, styleDescription: "Flat and plain.", uprightRotation: "0", confidence: 0.9, ...over,
  }) as never;
const pending = () => createItem({ name: "New piece", labelState: "pending" });
const db = await getDb();

const a = await pending();
await applyLabel(a.id, "main", label({}));
let row = (await getItem(a.id))!;
check("sandals the model filed under Accessories land in Shoes", row.category === "shoes", row.category);
check("...remembering where from", row.categoryFrom === "accessory");
check("...without a fit no control could show", row.fit === null);
check("...and are found by 'shoes'", (await listItems({ q: "shoes" })).some((i) => i.id === a.id));
check("...with nothing marked as endorsed", row.reviewedVia === null && row.categorySettled === 0);

await settleCategory(a.id, "accessory");
row = (await getItem(a.id))!;
check("Undo puts it back and settles it", row.category === "accessory" && row.categoryFrom === null && row.categorySettled === 1);
check("...and does not endorse the other labels", row.reviewedVia === null, row.reviewedVia);
await db.update(t.items).set({ labelState: "pending" }).where(eq(t.items.id, a.id));
await applyLabel(a.id, "main", label({}));
check("a later read does not move it again", (await getItem(a.id))!.category === "accessory");

const b = await pending();
await applyLabel(b.id, "main", label({ name: "Grey wool cardigan", category: "top", subcategory: "cardigan" }));
row = (await getItem(b.id))!;
check("a cardigan is not second-guessed", row.category === "top" && row.categoryFrom === null);

const c = await pending();
await applyLabel(c.id, "main", label({}));
await updateItem(c.id, { name: "Black sandals", category: "shoes" });
check("saving the form unchanged keeps the undo", (await getItem(c.id))!.categoryFrom === "accessory");
await updateItem(c.id, { category: "other" });
row = (await getItem(c.id))!;
check("picking another category in the form settles it", row.categorySettled === 1 && row.categoryFrom === null);

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall passed");
