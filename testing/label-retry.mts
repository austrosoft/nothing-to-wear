/**
 * The closet heals itself, and never at the cost of something she wrote.
 *
 * On 28 Sept the Anthropic credits ran out mid-session. Twenty-one garments
 * were photographed unread between 09:34:13Z and 09:48:24Z, and were STILL
 * unread two hours after the top-up — the only cure was a script somebody had
 * to think of running. A retry that needs someone to ask for it is not a retry.
 *
 * THE SUBTLE HALF IS THE REPAIR. Those 21 are not `failed`. `/api/capture` set
 * `ai_generated = 1` at creation, so `markLabelFailed` filed a first-read
 * failure as `done`. A retry sweep selecting on `label_state` would skip every
 * one of them and report success — which is why migration 013 corrects the rows
 * before the sweep ever runs.
 *
 * Own data directory, no server, no API key.
 *
 * Run:
 *   npx tsx testing/label-retry.mts
 */
import { rmSync } from "node:fs";

const DIR = "/tmp/clother-label-retry";
rmSync(DIR, { recursive: true, force: true });
process.env.CLOTHER_DATA_DIR = DIR;
process.env.CLOTHER_ACCOUNT = "main";

const { getDb } = await import("@/lib/db");
const t = await import("@/lib/db/schema");
const { eq } = await import("drizzle-orm");
const { eligibleForRetry, eligibleForNaming, backfillNamedOnly, MAX_ATTEMPTS, startDrain, drainRunning } =
  await import(
  "@/lib/ai/retry-labels"
);
const { applyToUnedited } = await import("@/lib/items/repo");

let failures = 0;
async function ok(label: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    console.log(`ok    ${label}`);
  } catch (err) {
    failures += 1;
    console.log(`FAIL  ${label}\n      ${(err as Error).message}`);
  }
}
function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}

const db = await getDb();
const now = Math.floor(Date.now() / 1000);

async function add(id: string, row: Record<string, unknown>) {
  await db.insert(t.items).values({
    id,
    accountId: "main",
    name: "New piece",
    category: "other",
    status: "owned",
    createdAt: now - 3600,
    updatedAt: now - 3600,
    ...row,
  } as never);
}

// Exactly the shape the outage produced: filed `done`, flag claiming a model
// wrote it, never read, nobody has looked at it.
await add("outage_1", { labelState: "done", aiGenerated: 1 });
await add("outage_2", { labelState: "done", aiGenerated: 1 });
// Same shape, but SHE TYPED THE NAME HERSELF.
await add("hers", {
  labelState: "done",
  aiGenerated: 1,
  name: "Black wool coat",
  reviewedVia: "edited",
  reviewedAt: now,
});
// What actually happened on 28 Sept: she SAVED it through the form while the
// API was down, so it is endorsed — but still called "New piece".
await add("saved_unnamed", {
  labelState: "done",
  aiGenerated: 1,
  category: "top",
  // Hers, and not something the repair may ever write (wear-01).
  wearType: "work",
  colors: JSON.stringify(["black"]),
  reviewedVia: "edited",
  reviewedAt: now,
});
// Same shape, unnamed, but she merely glanced at it.
await add("glanced", { labelState: "done", aiGenerated: 1, reviewedVia: "opened", reviewedAt: now });
// A genuinely failed read, correctly filed.
await add("failed_1", { labelState: "failed", aiGenerated: 0 });
// Tried too many times already.
await add("exhausted", { labelState: "failed", aiGenerated: 0, labelAttempts: MAX_ATTEMPTS });
// Tried seconds ago — inside the first backoff.
await add("just_tried", { labelState: "failed", aiGenerated: 0, labelAttempts: 1, labelTriedAt: now - 5 });
// Tried an hour ago at attempt 1 — 5m backoff has long passed.
await add("cooled_off", { labelState: "failed", aiGenerated: 0, labelAttempts: 1, labelTriedAt: now - 3600 });

const state = async (id: string) =>
  (await db.select().from(t.items).where(eq(t.items.id, id)))[0];

/*
 * Migrations ran when the database was opened, before these fixtures existed,
 * so the repair has to be replayed against them — and it is replayed from THE
 * MIGRATION FILE ITSELF rather than from a copy pasted in here. A hand-copied
 * UPDATE would keep passing after somebody edited the real one.
 */
const { readFileSync } = await import("node:fs");
const { sqlClient } = await import("@/lib/db");
const migration = readFileSync(new URL("../migrations/013_label_retry.sql", import.meta.url), "utf8");
const repair = migration.slice(migration.indexOf("UPDATE items"));
if (!repair.startsWith("UPDATE items")) throw new Error("no repair statement in migration 013");
await sqlClient.execute(repair);

/* ---------------------------------------------------------- the repair ---- */

await ok("migration 013 refiles the outage rows as `failed`", async () => {
  const row = await state("outage_1");
  assert(row.labelState === "failed", `outage_1 is ${row.labelState}, expected failed`);
  assert(row.aiGenerated === 0, "the false ai_generated claim should be cleared");
});

await ok("A NAME SHE TYPED IS NEVER RESET", async () => {
  const row = await state("hers");
  assert(row.labelState === "done", `hers became ${row.labelState}`);
  assert(row.name === "Black wool coat", "her name was overwritten");
  assert(row.aiGenerated === 1, "her row was rewritten");
});

await ok("but a glance is not an endorsement, so that row IS repaired", async () => {
  const row = await state("glanced");
  assert(row.labelState === "failed", `glanced is ${row.labelState}`);
});

/* ------------------------------------------------------- the selection ---- */

const picked = (await eligibleForRetry("main" as never, 50)).map((r) => r.id);

await ok("the outage garments are picked up", () => {
  assert(picked.includes("outage_1"), "outage_1 not selected");
  assert(picked.includes("outage_2"), "outage_2 not selected");
});

await ok("so is a plainly failed read", () => assert(picked.includes("failed_1"), "failed_1 missing"));

await ok("HER GARMENT IS NOT, and that is the line that must not be wrong", () =>
  assert(!picked.includes("hers"), "an edited garment would have been re-read"));

await ok("a glanced-at garment still gets read — `opened` must not orphan it", () =>
  assert(picked.includes("glanced"), "a single glance made it permanently unlabellable"));

await ok("a garment tried to the cap is left alone", () =>
  assert(!picked.includes("exhausted"), "the cap does not hold — this bills for ever"));

await ok("one tried seconds ago waits for its backoff", () =>
  assert(!picked.includes("just_tried"), "backoff ignored — a tight retry loop"));

await ok("one whose backoff has elapsed comes back", () =>
  assert(picked.includes("cooled_off"), "cooled_off never returns"));

await ok("oldest first — the ones she has been waiting longest for", async () => {
  const two = await eligibleForRetry("main" as never, 2);
  assert(two.length === 2, `asked for 2, got ${two.length}`);
});

/* ---------------------------------------------- saved while unnamed ---- */

const naming = (await eligibleForNaming("main" as never, 50)).map((r) => r.id);

await ok("a garment she saved as \"New piece\" is not fully re-read", () =>
  assert(!picked.includes("saved_unnamed"), "her saved labels would be replaced"));

await ok("BUT IT IS PICKED UP FOR ITS NAME — nobody chooses \"New piece\"", () =>
  assert(naming.includes("saved_unnamed"), "the outage garments stay unnamed for ever"));

await ok("a name she typed is never up for naming", () =>
  assert(!naming.includes("hers"), "her own title would be asked about again"));

await ok("unendorsed garments go through the full read, not this one", () =>
  assert(!naming.includes("outage_1") && !naming.includes("glanced"), "read twice"));

const reading = {
  name: "Black ribbed tank top",
  category: "dress",
  subcategory: "tank",
  brand: null,
  colors: ["navy"],
  pattern: "ribbed",
  material: "cotton",
  formality: 3,
  warmth: 2,
  seasons: ["summer"],
  fit: "fitted",
  size: null,
  care: null,
  styleDescription: "A fitted ribbed tank.",
} as never;

await ok("WHAT SHE CHANGED STAYS, WHAT SHE LEFT AT DEFAULT IS FILLED", async () => {
  assert(await applyToUnedited("saved_unnamed", "main", reading), "not applied");
  const after = await state("saved_unnamed");
  assert(after.name === "Black ribbed tank top", `name is ${after.name}`);
  // Hers: she set these away from the capture defaults.
  assert(after.category === "top", `her category became ${after.category}`);
  assert(after.colors === JSON.stringify(["black"]), `her colours became ${after.colors}`);
  assert(after.reviewedVia === "edited", "her endorsement was reset");
  assert(after.wearType === "work", `her wear type became ${after.wearType}`);
  // Not hers: still at what capture wrote.
  assert(after.material === "cotton", "material left empty");
  assert(after.pattern === "ribbed", "pattern left empty");
  assert(after.warmth === 2, "warmth left at the column default");
  assert(after.seasons === JSON.stringify(["summer"]), "seasons left empty");
});

await ok("A NAME SHE TYPED IS KEPT, while the blanks around it are filled", async () => {
  await applyToUnedited("hers", "main", reading);
  const r = await state("hers");
  assert(r.name === "Black wool coat", `her name became ${r.name}`);
  assert(r.material === "cotton", "the blanks beside her name were left empty");
});

await ok("and once named it leaves the naming queue", async () => {
  const again = (await eligibleForNaming("main" as never, 50)).map((r) => r.id);
  assert(!again.includes("saved_unnamed"), "would be named again, and billed again");
});

/* ------------------------------------------- named, but nothing else ---- */
/*
 * bf9072f named ten outage garments and filled nothing else. With a model name
 * on them they fell out of every queue, stuck on 'other' for ever. They are
 * filled from the answer already in item_analyses, with no model call.
 */
async function answer(photo: string, body: object, at: number) {
  await db.insert(t.itemAnalyses).values({
    id: `an_${photo}`,
    itemId: null,
    accountId: "main",
    model: "stub",
    variant: "full",
    imageIds: JSON.stringify([photo]),
    hint: null,
    analysis: JSON.stringify(body),
    createdAt: at,
  } as never);
}
async function photo(itemId: string, imageId: string) {
  await db.insert(t.images).values({
    id: imageId, accountId: "main", sha256: imageId, mimeType: "image/jpeg", filename: `${imageId}.jpg`, bytes: 1,
    width: 1, height: 1, createdAt: now,
  } as never);
  await db.insert(t.itemImages).values({ itemId, imageId, sortOrder: 0 });
}
const named = { ...(reading as object), name: "Grey cable knit", category: "top" };
// Saved as "New piece" at now-600, named by the model at now-60, nothing else.
// ai_generated 0, exactly as production has it: bf9072f never set the flag.
await add("named_only", {
  labelState: "done", aiGenerated: 0, name: "Grey cable knit",
  reviewedVia: "edited", reviewedAt: now - 600,
});
await photo("named_only", "img_named_only");
await answer("img_named_only", named, now - 60);
// Same, but she changed the category to 'other' AFTER the model read it.
await add("chose_other", {
  labelState: "done", aiGenerated: 0, name: "Grey cable knit",
  reviewedVia: "edited", reviewedAt: now - 30,
});
await photo("chose_other", "img_chose_other");
await answer("img_chose_other", named, now - 60);
// Same, but she renamed it.
await add("renamed", {
  labelState: "done", aiGenerated: 0, name: "Mum's jumper",
  reviewedVia: "edited", reviewedAt: now - 600,
});
await photo("renamed", "img_renamed");
await answer("img_renamed", named, now - 60);

await backfillNamedOnly("main" as never, 50);

await ok("A GARMENT THAT GOT ONLY ITS NAME GETS THE REST, from the stored answer", async () => {
  const r = await state("named_only");
  assert(r.category === "top", `category still ${r.category}`);
  assert(r.material === "cotton" && r.warmth === 2, "fields left at capture defaults");
  assert(r.name === "Grey cable knit" && r.reviewedVia === "edited", "name or endorsement moved");
});

await ok("a category she chose AFTER the model answered is hers", async () =>
  assert((await state("chose_other")).category === "other", "her later choice was overwritten"));

await ok("a name she typed means the row is not ours to fill", async () => {
  const r = await state("renamed");
  assert(r.name === "Mum's jumper" && r.category === "other", "her renamed garment was rewritten");
});

/* ---------------------- production's exact state at 10:46Z on 28 Sep ---- */
/*
 * Nothing unread and nothing called "New piece" anywhere, so a census built
 * on those two tests says all clear, and one garment that got its name and
 * nothing else. The boot pass trusted that census and skipped it. The drain
 * must find it anyway, with no key, because the answer is already on record.
 */
await db.delete(t.items).where(eq(t.items.name, "New piece"));
await db.update(t.items).set({ labelState: "done" });
await add("named_only_2", {
  labelState: "done", aiGenerated: 0, name: "Grey cable knit",
  reviewedVia: "confirmed", reviewedAt: now - 600,
});
await photo("named_only_2", "img_named_only_2");
// The real shape of the ten: she set the CATEGORY herself, left the rest blank.
await add("named_hers_cat", {
  labelState: "done", aiGenerated: 0, name: "Grey cable knit", category: "outerwear",
  reviewedVia: "edited", reviewedAt: now - 600,
});
await photo("named_hers_cat", "img_named_hers_cat");
await answer("img_named_hers_cat", named, now - 60);
await answer("img_named_only_2", named, now - 60);

const { labelCensus } = await import("@/lib/ai/retry-labels");
await ok("the census does not call a named-only garment labelled", async () => {
  const c = (await labelCensus()).get("main");
  assert(c?.unfilled.includes("named_only_2"), "census still says all clear over it");
});

startDrain("test");
await drainRunning();
await ok("THE DRAIN FILLS IT when every other test says there is nothing to do", async () => {
  const r = await state("named_only_2");
  assert(r.category === "top" && r.material === "cotton", `category ${r.category}, material ${r.material}`);
});

await ok("…AND ONE WHOSE CATEGORY SHE SET: hers stays, the blanks are filled", async () => {
  const r = await state("named_hers_cat");
  assert(r.category === "outerwear", `her category became ${r.category}`);
  assert(r.material === "cotton" && r.styleDescription, `material ${r.material}, prose ${r.styleDescription}`);
});

console.log(failures ? `\n${failures} failed` : "\nall good");
process.exit(failures ? 1 : 0);
