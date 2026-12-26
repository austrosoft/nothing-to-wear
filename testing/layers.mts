/**
 * layer-02: what counts as an open layer, and a board that shows every piece.
 * Pure functions: no server, no browser, no key.
 *
 *   npx tsx testing/layers.mts
 */
import { rmSync } from "node:fs";
import { getRenderer } from "@/lib/render/collage";
import type { BoardItem } from "@/lib/render/types";
import { isLayer, OUTFIT_SLOTS, slotLimit, tryOnGaps, withTopPick, type OutfitSlot } from "@/lib/taxonomy";

process.env.CLOTHER_DATA_DIR = "/tmp/clother-layers-unit";
rmSync(process.env.CLOTHER_DATA_DIR, { recursive: true, force: true });
const { serialiseItem, validateOutfits } = await import("@/lib/ai/stylist");

let failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed++;
};
const g = (name: string, category = "top", subcategory: string | null = null) => ({ id: name, name, category, subcategory });

/* ---- what is a layer ---- */
for (const item of [
  g("Grey wool cardigan"),
  g("Soft grey knit", "top", "cropped cardigan"),
  g("Denim overshirt"),
  g("Silk kimono"),
  g("Open-front knit"),
])
  check(`layer: ${item.name}`, isLayer(item));
for (const item of [
  g("White tee"),
  g("Ribbed knit vest", "top", "sweater vest"),
  g("Kimono-sleeve blouse"),
  g("Cardigan-stitch jumper"),
  g("Longline cardigan coat", "outerwear"),
  g("Kimono robe", "sleepwear"),
])
  check(`not a layer: ${item.name} (${item.category})`, !isLayer(item));

/* ---- the builder's top slot ---- */
const names = (xs: { name: string }[]) => xs.map((x) => x.name).join("+");
const [tee, blouse, cardi, shirt] = [g("Tee"), g("Blouse"), g("Cardigan"), g("Overshirt")];
check("a cardigan joins the top", names(withTopPick([tee], cardi)) === "Tee+Cardigan");
check("a new top keeps the cardigan on", names(withTopPick([tee, cardi], blouse)) === "Blouse+Cardigan");
check("a second layer replaces the first", names(withTopPick([tee, cardi], shirt)) === "Tee+Overshirt");
check("a top still replaces a top", names(withTopPick([tee], blouse)) === "Blouse");

/* ---- the board ---- */
let n = 0;
const piece = (slot: OutfitSlot, layer = false): BoardItem => ({ itemId: `i${n++}`, imageId: null, slot, layer, name: slot });
const draw = (...items: BoardItem[]) => getRenderer("collage").layout(items).placed;
const zone = (placed: ReturnType<typeof draw>, item: BoardItem) => placed.find((p) => p.itemId === item.itemId)!;

{
  const [dress, over] = [piece("dress"), piece("top", true)];
  const placed = draw(dress, over);
  check("dress + cardigan: both drawn", placed.length === 2);
  check("dress + cardigan: the cardigan is beside, the dress keeps the centre", zone(placed, over).x < zone(placed, dress).x);
  check("dress + cardigan: the cardigan is drawn over the dress", zone(placed, over).z > zone(placed, dress).z);
  const [top, over2, bottom] = [piece("top"), piece("top", true), piece("bottom")];
  const p2 = draw(top, over2, bottom);
  check("top + cardigan: the top keeps its full size", zone(p2, top).height === zone(draw(top, bottom), top).height);
  check("top + cardigan: the cardigan is beside it", zone(p2, over2).x < zone(p2, top).x);
  check("cardigan alone is the top", zone(draw(over2, bottom), over2).x === zone(p2, top).x);
}

// Every combination of slots, each filled 0..limit (accessories to 4), with
// and without a layer: nothing missing, nothing off the board or crushed.
let combos = 0;
let missing = 0;
let bad = 0;
const fill = (i: number, acc: BoardItem[]) => {
  if (i === OUTFIT_SLOTS.length) {
    combos++;
    const placed = draw(...acc);
    if (new Set(placed.map((p) => p.itemId)).size !== acc.length) missing++;
    if (placed.some((p) => p.x < 0 || p.y < 0 || p.x + p.width > 100.01 || p.y + p.height > 100.01 || p.height < 4)) bad++;
    return;
  }
  const slot = OUTFIT_SLOTS[i];
  for (let k = 0; k <= Math.min(slotLimit(slot), 4); k++) {
    fill(i + 1, [...acc, ...Array.from({ length: k }, () => piece(slot))]);
    if (slot === "top" && k) fill(i + 1, [...acc, ...Array.from({ length: k }, (_, j) => piece(slot, j === k - 1))]);
  }
};
fill(0, []);
check("no look is ever drawn with fewer pieces than it has", missing === 0, `${missing} of ${combos}`);
check("every piece is on the board", bad === 0, `${bad} of ${combos}`);

/* ---- the stylist and try-on ---- */
type Cat = Parameters<typeof validateOutfits>[1][number];
const full = (x: ReturnType<typeof g>) =>
  ({ ...x, colors: [], seasons: [], formality: 2, warmth: 3, primaryImageId: null, imageIds: [] }) as unknown as Cat;
const catalogue = [full(g("Slip dress", "dress")), full(cardi)];
check("the catalogue line says layer", serialiseItem(catalogue[1], 260).includes("| top, layer |"));
check("and does not for a plain top", serialiseItem(full(tee), 260).includes("| top |"));
const { outfits } = validateOutfits(
  { outfits: [{ name: "L", rationale: "r", pieces: catalogue.map((c) => ({ itemId: c.id, slot: c.category, styleNote: null })) }] },
  catalogue,
);
check("a stylist look of dress + cardigan keeps both", outfits[0]?.pieces.length === 2);
check("and marks the cardigan for the board", outfits[0]?.pieces.some((p) => p.layer) === true);
check("try-on: cardigan and jeans still needs a tee under it", tryOnGaps([cardi, g("Jeans", "bottom")]).includes("top"));
check("try-on: cardigan over a dress needs no tee", !tryOnGaps([cardi, g("Slip dress", "dress")]).includes("top"));

console.log(failed ? `\n${failed} failed` : "\nall good");
process.exit(failed ? 1 : 0);
