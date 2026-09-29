/**
 * alpha-07: "Remove from look" in validateOutfits — the lock in CODE, not the
 * prompt. Dominik: "this shirt is oversized, I don't need pants, I'll put on
 * leggings" and "if I remove the purse, make sure the next one AI generates
 * doesn't have a purse." Classic never passes `removedSlots`, and without it
 * nothing changes — asserted as the negative control.
 *
 *   npx tsx testing/remove-slot.mts
 */
import { rmSync } from "node:fs";

const DIR = "/tmp/clother-remove-slot";
rmSync(DIR, { recursive: true, force: true });
process.env.CLOTHER_DATA_DIR = DIR;

const { validateOutfits } = await import("@/lib/ai/stylist");

let failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed++;
};

const item = (id: string, category: string) =>
  ({ id, category, name: id, primaryImageId: null, imageIds: [] }) as unknown as Parameters<typeof validateOutfits>[1][number];
const catalogue = [item("shirt", "top"), item("jeans", "bottom"), item("boots", "shoes"), item("tote", "bag")];
const look = (...ids: string[]) => ({
  shortfall: null,
  outfits: [{ name: "L", rationale: "r", pieces: ids.map((itemId) => ({ itemId, slot: catalogue.find((c) => c.id === itemId)!.category as "top", styleNote: null })) }],
});
const kept = (ids: string[], rules?: Parameters<typeof validateOutfits>[3]) => validateOutfits(look(...ids), catalogue, 1, rules).outfits.length === 1;

check("classic, no rule: top + bottom is wearable", kept(["shirt", "jeans", "boots"]));
check("classic, no rule: a top alone is NOT (negative control)", !kept(["shirt", "boots"]));
check("bottom removed: a top alone IS wearable — she brings the leggings", kept(["shirt", "boots"], { removedSlots: new Set(["bottom"]) }));
check("bag removed: a look with a bag is rejected whole", !kept(["shirt", "jeans", "tote"], { removedSlots: new Set(["bag"]) }));
check("bag removed: the same look without it is fine", kept(["shirt", "jeans"], { removedSlots: new Set(["bag"]) }));
check("a kept piece outranks its removed slot", kept(["shirt", "jeans", "tote"], { removedSlots: new Set(["bag"]), required: ["tote"] }));
check("nothing at all is never wearable, whatever was removed", !kept([], { removedSlots: new Set(["top", "bottom"]) }));

console.log(failed ? `\n${failed} failed` : "\nall good");
process.exit(failed ? 1 : 0);
