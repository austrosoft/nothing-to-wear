/**
 * alpha-05: "Familiar" is EARNED. Dominik: "if there's nothing familiar, how
 * are you figuring out it is familiar?" The model's level is a guess about the
 * look; the word needs a saved outfit sharing two main pieces. Unproven, the
 * same look reads "Safe". And "Familiar" and "New pairing" never share a card.
 *
 * No server, no database: the rule is pure, so it is tested as one.
 *   npx tsx testing/familiar.mts
 */
import {
  corePairs,
  isVerifiedFamiliar,
  levelLabel,
  pairingFlags,
} from "@/lib/ai/stylist-alpha-types";

let failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed++;
};

type P = { itemId: string; slot: "top" | "bottom" | "shoes" | "bag" | "jewelry" | "outerwear" };
const look: P[] = [
  { itemId: "tee", slot: "top" },
  { itemId: "jeans", slot: "bottom" },
  { itemId: "boots", slot: "shoes" },
  { itemId: "tote", slot: "bag" },
];
const savedFrom = (...outfits: P[][]) => new Set(outfits.flatMap((o) => corePairs(o)));

// 0 saved outfits: nothing can be familiar.
const none = savedFrom();
const f0 = pairingFlags(look, none);
check("0 saved: not verified", !f0.verifiedFamiliar);
check("…so a familiar-level look reads Safe", levelLabel({ level: "familiar", ...f0 }) === "Safe");
check("…and every pairing is new", f0.newPairing);

// A saved outfit sharing two MAIN pieces: Familiar.
const two = savedFrom([{ itemId: "tee", slot: "top" }, { itemId: "jeans", slot: "bottom" }, { itemId: "trainers", slot: "shoes" }]);
const f2 = pairingFlags(look, two);
check("a saved outfit sharing top + bottom: verified", f2.verifiedFamiliar);
check("…reads Familiar", levelLabel({ level: "familiar", ...f2 }) === "Familiar");
check("…and never New pairing on the same card", !f2.newPairing);

// Sharing only a bag (and shoes): not the same kind of outfit.
const bagOnly = savedFrom([{ itemId: "shirt", slot: "top" }, { itemId: "skirt", slot: "bottom" }, { itemId: "tote", slot: "bag" }, { itemId: "boots", slot: "shoes" }]);
check("a saved outfit sharing only a bag and shoes: not verified", !isVerifiedFamiliar(look, bagOnly));
check("…reads Safe", levelLabel({ level: "familiar", ...pairingFlags(look, bagOnly) }) === "Safe");

// One main piece in common is not two.
const one = savedFrom([{ itemId: "tee", slot: "top" }, { itemId: "skirt", slot: "bottom" }]);
check("one main piece in common: not verified", !isVerifiedFamiliar(look, one));

// Two main pieces split across two outfits are not one outfit.
const split = savedFrom([{ itemId: "tee", slot: "top" }, { itemId: "skirt", slot: "bottom" }], [{ itemId: "shirt", slot: "top" }, { itemId: "jeans", slot: "bottom" }]);
check("top in one outfit, bottom in another: not verified", !isVerifiedFamiliar(look, split));

// Stretch and Wild card keep their words whatever the history.
check("Stretch stays Stretch", levelLabel({ level: "stretch", verifiedFamiliar: true }) === "Stretch" && levelLabel({ level: "stretch", verifiedFamiliar: false }) === "Stretch");
check("Wild card stays Wild card", levelLabel({ level: "wild", verifiedFamiliar: false }) === "Wild card");

// The invariant, over every combination of this closet's history.
const all = [none, two, bagOnly, one, split];
check("never Familiar and New pairing together", all.every((s) => {
  const f = pairingFlags(look, s);
  return !(levelLabel({ level: "familiar", ...f }) === "Familiar" && f.newPairing);
}));

console.log(failed ? `\n${failed} failed` : "\nall good");
process.exit(failed ? 1 : 0);
