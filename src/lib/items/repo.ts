import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { getDb, sqlClient } from "@/lib/db";
import { deleteImage, imageInUse } from "@/lib/storage/images";
import { currentAccountId } from "@/lib/accounts";
import { linkAnalysesToItem } from "./analyses";
import { guardCategory } from "./category-check";
import { searchItems } from "./search";
import { forgetPreviewsWithItem } from "@/lib/outfits/previews";
import * as t from "@/lib/db/schema";
import type { ItemRow } from "@/lib/db/schema";
import { DEFAULT_WEAR_TYPE, fitForCategory } from "@/lib/taxonomy";
import type { Category, ItemStatus, Season, WearType } from "@/lib/taxonomy";
import type { GarmentAnalysis } from "@/lib/ai/schemas";

export interface ItemColor {
  name: string;
  hex: string;
}

/** An item with its JSON columns parsed and its photos attached. */
export interface Item extends Omit<ItemRow, "colors" | "seasons"> {
  colors: ItemColor[];
  seasons: Season[];
  imageIds: string[];
}

function safeParse<T>(value: string | null, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function hydrate(row: ItemRow, imageIds: string[] = []): Item {
  return {
    ...row,
    colors: safeParse<ItemColor[]>(row.colors, []),
    seasons: safeParse<Season[]>(row.seasons, []),
    imageIds,
  };
}

/** Everything a search should be able to match on, flattened to one string. */
function searchBody(row: ItemRow) {
  const colors = safeParse<ItemColor[]>(row.colors, []).map((c) => c.name);
  const seasons = safeParse<string[]>(row.seasons, []);
  return [
    row.name,
    row.category,
    row.subcategory,
    row.brand,
    row.material,
    row.pattern,
    row.fit,
    row.size,
    ...colors,
    ...seasons,
    row.notes,
    row.styleDescription,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Keeps migration 002's index current. Nothing reads it since find-01 (search
 * is `items/search.ts`); it is still written so that going back is a revert
 * and not a revert plus a rebuild of everybody's index.
 */
async function syncFts(row: ItemRow) {
  await sqlClient.execute({ sql: "DELETE FROM items_fts WHERE item_id = ?", args: [row.id] });
  await sqlClient.execute({
    sql: "INSERT INTO items_fts (item_id, body) VALUES (?, ?)",
    args: [row.id, searchBody(row)],
  });
}

async function imageIdsFor(itemIds: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (!itemIds.length) return map;
  const db = await getDb();
  const rows = await db
    .select()
    .from(t.itemImages)
    .where(inArray(t.itemImages.itemId, itemIds))
    .orderBy(t.itemImages.sortOrder);
  for (const r of rows) {
    const list = map.get(r.itemId) ?? [];
    list.push(r.imageId);
    map.set(r.itemId, list);
  }
  return map;
}

export interface ListFilters {
  category?: Category;
  /**
   * Garment types to admit, or "untagged" for the ones she has not said. The
   * stylist passes the admitted list for a Work/Non-work request.
   */
  wearTypes?: readonly WearType[];
  untaggedOnly?: boolean;
  status?: ItemStatus;
  /** Free-text query. Falsy means no text filter. */
  q?: string;
  limit?: number;
  /**
   * Only garments that actually carry a label.
   *
   * For the stylist and anything else that REASONS about a wardrobe. A garment
   * still being read is "New piece" in category "other" with no colours, and
   * feeding that to a model is worse than not having it: it does not say "I
   * know nothing about this", it says "this is a nondescript other".
   *
   * Deliberately includes labels nobody has confirmed yet. Excluding those
   * would make a batch of twenty photos useless until she had reviewed all
   * twenty, which is the opposite of the point of labelling in the background.
   */
  labelledOnly?: boolean;
}

export async function listItems(filters: ListFilters = {}): Promise<Item[]> {
  const db = await getDb();
  const limit = filters.limit ?? 500;

  // Every read is scoped to the current closet. A missed scope here does not
  // throw — it quietly shows someone else's garments — so it goes in the base
  // condition list rather than being added per call site.
  const accountId = await currentAccountId();

  const conditions = [
    eq(t.items.accountId, accountId),
    filters.category ? eq(t.items.category, filters.category) : undefined,
    filters.status ? eq(t.items.status, filters.status) : undefined,
    filters.labelledOnly ? eq(t.items.labelState, "done") : undefined,
    filters.wearTypes ? inArray(t.items.wearType, [...filters.wearTypes]) : undefined,
    filters.untaggedOnly ? isNull(t.items.wearType) : undefined,
  ].filter((c) => c !== undefined);

  const rows = await db
    .select()
    .from(t.items)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(t.items.createdAt))
    // A search reads the whole closet and the limit applies to what it found,
    // or an older garment would be unfindable however exactly she typed it.
    .limit(filters.q?.trim() ? -1 : limit);

  const images = await imageIdsFor(rows.map((r) => r.id));
  const items = rows.map((r) => hydrate(r, images.get(r.id) ?? []));
  return filters.q?.trim() ? searchItems(items, filters.q).items.slice(0, limit) : items;
}

export async function getItem(id: string): Promise<Item | null> {
  const db = await getDb();
  const accountId = await currentAccountId();
  // Scoped, so a garment id from the test closet 404s in the main one rather
  // than rendering — otherwise a stale link or a guessed id crosses closets.
  const [row] = await db
    .select()
    .from(t.items)
    .where(and(eq(t.items.id, id), eq(t.items.accountId, accountId)))
    .limit(1);
  if (!row) return null;
  const images = await imageIdsFor([id]);
  return hydrate(row, images.get(id) ?? []);
}

export type ItemInput = Partial<
  Omit<ItemRow, "id" | "createdAt" | "updatedAt" | "colors" | "seasons">
> & {
  colors?: ItemColor[];
  seasons?: Season[];
};

/**
 * One line per write, naming the closet it landed in.
 *
 * This exists because of an hour spent on a false alarm. Four DELETEs appeared
 * in the production access log from a `curl` client, and nothing anywhere could
 * say WHICH closet they hit — the logs carry the path and the status and no
 * account at all, so a tester cleaning up after itself and someone destroying
 * an irreplaceable wardrobe are the same four lines. It had to be escalated to
 * the owner and answered by querying both closets by hand.
 *
 * The account id, not the cookie: which closet, never who. Enough to attribute
 * a deletion in seconds at three in the morning, and nothing more.
 */
function logWrite(action: string, accountId: string, id: string) {
  console.log(`[items] ${action} account=${accountId} item=${id}`);
}

export async function createItem(input: ItemInput, imageIds: string[] = []): Promise<Item> {
  const db = await getDb();
  const now = Math.floor(Date.now() / 1000);
  const id = nanoid(12);
  // A garment lands in whichever closet is being looked at, so a tester adding
  // items while switched to the test closet never touches the real wardrobe.
  const accountId = await currentAccountId();

  const [row] = await db
    .insert(t.items)
    .values({
      id,
      accountId,
      name: input.name ?? "Untitled",
      category: input.category ?? "other",
      categoryFrom: input.categoryFrom ?? null,
      subcategory: input.subcategory ?? null,
      brand: input.brand ?? null,
      colors: JSON.stringify(input.colors ?? []),
      pattern: input.pattern ?? null,
      material: input.material ?? null,
      formality: input.formality ?? 2,
      warmth: input.warmth ?? 3,
      seasons: JSON.stringify(input.seasons ?? []),
      fit: input.fit ?? null,
      size: input.size ?? null,
      status: input.status ?? "owned",
      notes: input.notes ?? null,
      care: input.care ?? null,
      styleDescription: input.styleDescription ?? null,
      // Capture never passes it, so a new garment is the app's Anytime, marked
      // as the app's. Only a caller carrying her choice (the add form, after
      // a change) makes it hers. Migration 019.
      wearType: input.wearType ?? DEFAULT_WEAR_TYPE,
      wearTypeSource: input.wearType ? "her" : "default",
      primaryImageId: input.primaryImageId ?? imageIds[0] ?? null,
      aiGenerated: input.aiGenerated ?? 0,
      labelState: input.labelState ?? "done",
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  if (imageIds.length) {
    await db
      .insert(t.itemImages)
      .values(imageIds.map((imageId, i) => ({ itemId: id, imageId, sortOrder: i })));
  }

  await syncFts(row);
  logWrite("create", accountId, id);

  // Attach whatever the model said about these photos to the garment they
  // became. The answers were written on the analyse path, minutes and one edit
  // screen ago, and this is the first moment there is an item to hang them on.
  await linkAnalysesToItem(id, imageIds);

  return hydrate(row, imageIds);
}

export async function updateItem(id: string, input: ItemInput): Promise<Item | null> {
  const db = await getDb();
  const patch: Record<string, unknown> = { updatedAt: Math.floor(Date.now() / 1000) };

  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    patch[key] = key === "colors" || key === "seasons" ? JSON.stringify(value) : value;
  }
  /*
   * A wear type in the patch is her answer; null is "back to the default".
   * The form sends it only once she has changed it, so a save that never
   * touched the control leaves the app's Anytime marked as the app's.
   */
  if (input.wearType === null) {
    patch.wearType = DEFAULT_WEAR_TYPE;
    patch.wearTypeSource = "default";
  } else if (input.wearType) {
    patch.wearTypeSource = "her";
  }

  /*
   * Editing a garment IS reviewing it. The only caller of this is a person
   * changing fields — the AI writes through applyLabel, which is a different
   * query precisely so that a model can never mark its own work as checked.
   */
  patch.reviewedAt ??= Math.floor(Date.now() / 1000);
  /*
   * And the strongest thing on the ladder. Set unconditionally rather than
   * `??=`, because this route is only ever a person pressing Save: saving the
   * form unchanged is still her answer, and an earlier `opened` must give way
   * to it.
   */
  patch.reviewedVia = "edited";

  /*
   * And it counts as labelled. A garment she has typed into is labelled by the
   * best available authority, whether the model failed or never finished, so it
   * must stop being excluded from the stylist and stop asking for a name.
   *
   * This also settles the race in her favour: applyLabel only writes while the
   * state is `pending`, so promoting to `done` here means a model answering
   * late finds the door shut.
   */
  patch.labelState ??= "done";

  /*
   * A category that CHANGES here is hers, and settles the question. The form
   * always sends one, so an unchanged category says nothing about it.
   */
  if (input.category) {
    patch.categorySettled = sql`case when ${t.items.category} <> ${input.category} then 1 else ${t.items.categorySettled} end`;
    patch.categoryFrom = sql`case when ${t.items.category} <> ${input.category} then null else ${t.items.categoryFrom} end`;
  }

  // Scoped, like every other write: an id alone must not reach another closet.
  const accountId = await currentAccountId();
  const [row] = await db
    .update(t.items)
    .set(patch)
    .where(and(eq(t.items.id, id), eq(t.items.accountId, accountId)))
    .returning();
  if (!row) return null;

  await syncFts(row);
  logWrite("update", accountId, id);
  const images = await imageIdsFor([id]);
  return hydrate(row, images.get(id) ?? []);
}

/**
 * Deletes a garment, and the photos that belonged only to it.
 *
 * The item row and its `item_images` links go by cascade, but that used to be
 * where it stopped: the image rows and every rendition on disk survived, with
 * nothing in the app able to reach or remove them. A wardrobe on a 500MB volume
 * cannot afford to keep the photos of everything it has ever deleted.
 *
 * An image is only removed when no OTHER item still references it, because
 * images are content-addressed and deduplicated — photograph the same garment
 * twice and both items share one image row. Deleting one must not blank the
 * other.
 */
export async function deleteItem(id: string): Promise<boolean> {
  const db = await getDb();
  // Scoped: deleting by id must not reach across closets.
  const accountId = await currentAccountId();
  const [owned] = await db
    .select({ id: t.items.id })
    .from(t.items)
    .where(and(eq(t.items.id, id), eq(t.items.accountId, accountId)))
    .limit(1);
  if (!owned) return false;

  // Read the links before the cascade removes them.
  const linked = await db
    .select({ imageId: t.itemImages.imageId })
    .from(t.itemImages)
    .where(eq(t.itemImages.itemId, id));

  const rows = await db.delete(t.items).where(eq(t.items.id, id)).returning();
  await sqlClient.execute({ sql: "DELETE FROM items_fts WHERE item_id = ?", args: [id] });

  if (rows.length > 0) {
    // A kept look preview of a set that held this garment shows a look that
    // can no longer exist (026).
    await forgetPreviewsWithItem(accountId, id);
    for (const { imageId } of linked) {
      // Not only other garments: the same photo may be the kept try-on photo.
      if (!(await imageInUse(imageId))) await deleteImage(imageId);
    }
  }

  logWrite(rows.length > 0 ? "delete" : "delete-miss", accountId, id);
  return rows.length > 0;
}

/** Counts per category, for the closet filter bar. */
export async function categoryCounts(): Promise<Record<string, number>> {
  const db = await getDb();
  const accountId = await currentAccountId();
  const rows = await db
    .select({ category: t.items.category, n: sql<number>`count(*)` })
    .from(t.items)
    .where(eq(t.items.accountId, accountId))
    .groupBy(t.items.category);
  return Object.fromEntries(rows.map((r) => [r.category, Number(r.n)]));
}

/**
 * Sets (or clears) the wear type on many garments at once — the closet's
 * Select mode. A brand search → select all → Work, in one request.
 *
 * NOT a review. It says nothing about whether the labels are right, so
 * `reviewed_at`/`reviewed_via` are left alone: tagging forty garments as work
 * must not silently mark forty sets of AI labels as endorsed.
 *
 * Scoped to her closet in the WHERE, so an id from somebody else's closet
 * simply matches nothing.
 */
export async function setWearType(ids: string[], wearType: WearType | null): Promise<number> {
  const db = await getDb();
  const accountId = await currentAccountId();
  // Null is "Reset to Anytime": back to the app's default, not her answer —
  // it exists to undo a mistaken tag, and she never chose Anytime by it.
  const rows = await db
    .update(t.items)
    .set({
      wearType: wearType ?? DEFAULT_WEAR_TYPE,
      wearTypeSource: wearType ? "her" : "default",
      updatedAt: Math.floor(Date.now() / 1000),
    })
    .where(and(eq(t.items.accountId, accountId), inArray(t.items.id, ids)))
    .returning({ id: t.items.id });
  console.log(`[items] wear-type account=${accountId} set=${wearType ?? "reset"} count=${rows.length}`);
  return rows.length;
}

/** Turns a vision-pass result into a stored item awaiting user confirmation. */
export async function createItemFromAnalysis(
  analysis: GarmentAnalysis,
  imageIds: string[],
): Promise<Item> {
  const guarded = guardCategory(analysis);
  return createItem(
    {
      name: analysis.name,
      category: guarded.category,
      categoryFrom: guarded.from,
      subcategory: analysis.subcategory,
      brand: analysis.brand,
      colors: analysis.colors,
      pattern: analysis.pattern,
      material: analysis.material,
      formality: analysis.formality,
      warmth: analysis.warmth,
      seasons: analysis.seasons,
      // A necklace has no fit. The prompt says so; this is what makes it true.
      fit: fitForCategory(guarded.category, analysis.fit),
      size: analysis.size,
      care: analysis.care,
      styleDescription: analysis.styleDescription,
      aiGenerated: 1,
    },
    imageIds,
  );
}

/**
 * Puts a finished label onto a garment that was already in the closet.
 *
 * A photo becomes a garment immediately now, so by the time the model answers
 * there is a row waiting for it. Applied only while the garment is still
 * `pending`: once a person has touched it, or a previous pass has filled it in,
 * the model's answer is late and hers wins. Late arrivals are common here —
 * she may well have typed the name herself rather than wait.
 *
 * The analysis itself is still recorded either way, in item_analyses, so a
 * label that lost this race is not lost as evidence.
 */
export async function applyLabel(
  itemId: string,
  accountId: string,
  analysis: GarmentAnalysis,
): Promise<boolean> {
  const db = await getDb();
  const [before] = await db
    .select({ settled: t.items.categorySettled })
    .from(t.items)
    .where(and(eq(t.items.id, itemId), eq(t.items.accountId, accountId)))
    .limit(1);
  // "Black sandals" filed under Accessories goes to Shoes, with an undo.
  const guarded = guardCategory({ ...analysis, categorySettled: before?.settled });
  const [row] = await db
    .update(t.items)
    .set({
      name: analysis.name,
      category: guarded.category,
      categoryFrom: guarded.from,
      subcategory: analysis.subcategory,
      brand: analysis.brand,
      colors: JSON.stringify(analysis.colors ?? []),
      pattern: analysis.pattern,
      material: analysis.material,
      formality: analysis.formality,
      warmth: analysis.warmth,
      seasons: JSON.stringify(analysis.seasons ?? []),
      // A necklace has no fit. The prompt says so; this is what makes it true.
      fit: fitForCategory(guarded.category, analysis.fit),
      size: analysis.size,
      care: analysis.care,
      styleDescription: analysis.styleDescription,
      aiGenerated: 1,
      labelState: "done",
      updatedAt: Math.floor(Date.now() / 1000),
    })
    .where(
      and(
        eq(t.items.id, itemId),
        eq(t.items.accountId, accountId),
        eq(t.items.labelState, "pending"),
      ),
    )
    .returning();

  if (!row) return false;
  await syncFts(row);
  logWrite("label", accountId, itemId);
  if (guarded.from) logGuard(accountId, itemId, guarded.from, guarded.category);
  return true;
}

/** Two category names, never the garment's. */
function logGuard(accountId: string, itemId: string, from: Category, to: Category) {
  console.log(`[items] category-guard account=${accountId} item=${itemId} from=${from} to=${to}`);
}

/**
 * Her answer about where a garment belongs: undoing the app's move, taking its
 * suggestion, or refusing it (the category it already has). Either way it is
 * SETTLED and the app does not raise it again.
 *
 * Not `updateItem`, which marks every label on the garment as endorsed. This is
 * an answer about one field.
 */
export async function settleCategory(id: string, category: Category): Promise<Item | null> {
  const db = await getDb();
  const accountId = await currentAccountId();
  const [cur] = await db
    .select({ fit: t.items.fit })
    .from(t.items)
    .where(and(eq(t.items.id, id), eq(t.items.accountId, accountId)))
    .limit(1);
  if (!cur) return null;
  const [row] = await db
    .update(t.items)
    .set({
      category,
      categoryFrom: null,
      categorySettled: 1,
      // Sandals have no fit, and nothing could show or correct one left behind.
      fit: fitForCategory(category, cur.fit),
      updatedAt: Math.floor(Date.now() / 1000),
    })
    .where(and(eq(t.items.id, id), eq(t.items.accountId, accountId)))
    .returning();
  if (!row) return null;
  await syncFts(row);
  logWrite("category", accountId, id);
  const images = await imageIdsFor([id]);
  return hydrate(row, images.get(id) ?? []);
}

/** What `/api/capture` calls a garment before anything has read it. */
export const PLACEHOLDER_NAME = "New piece";

/**
 * Labels a garment she saved while it was unread — EVERY FIELD SHE LEFT ALONE.
 *
 * During the 28 Sept credit outage she saved all 21 unread garments through
 * the form while they were still called "New piece". A save is an endorsement,
 * so the retry sweep left them alone. But "New piece" means nothing ever read
 * it: the API was down. *"If you see something she edited, I'm happy to keep
 * her changes, but things she didn't edit, we should fix."*
 *
 * The row does not record which fields she touched, so the test is the value:
 * a field still at what `/api/capture` wrote (see `createItem`) was not hers,
 * and gets the model's answer; a field that differs was, and stays. `fit` is
 * checked against the category the garment ENDS UP with, hers or the model's.
 *
 * Only while the name is still the placeholder, and only if nothing changed
 * since it was read — if she edits mid-read, hers wins. `reviewed_via` is left
 * as she saved it.
 */
export async function applyToUnedited(
  itemId: string,
  accountId: string,
  analysis: GarmentAnalysis,
): Promise<boolean> {
  const db = await getDb();
  const [cur] = await db
    .select()
    .from(t.items)
    .where(and(eq(t.items.id, itemId), eq(t.items.accountId, accountId)))
    .limit(1);
  if (!cur) return false;
  /*
   * The name is fair game while it is the placeholder OR exactly what the
   * model called it: bf9072f wrote model names onto ten outage garments
   * before this function filled anything else, and a name we wrote is not a
   * name she chose. ANY OTHER NAME IS HERS AND IS KEPT — but that no longer
   * refuses the row. The rule is per FIELD: she typed a name, so the name is
   * hers; she left the colours blank, so the colours are ours to fill.
   */
  const modelName = analysis.name?.trim() || PLACEHOLDER_NAME;
  const nameIsOurs = cur.name === PLACEHOLDER_NAME || cur.name === modelName;

  const unset = (v: unknown) => v === null || v === "" || v === "[]";
  // Only the model's own answer is second-guessed. A category she chose is hers.
  const guarded =
    cur.category === "other"
      ? guardCategory({ ...analysis, categorySettled: cur.categorySettled })
      : { category: cur.category as Category, from: null };
  const category = guarded.category;
  const patch: Record<string, unknown> = {
    name: nameIsOurs ? modelName : cur.name,
    category,
    ...(guarded.from ? { categoryFrom: guarded.from } : {}),
    aiGenerated: 1,
    updatedAt: Math.floor(Date.now() / 1000),
  };
  if (unset(cur.subcategory)) patch.subcategory = analysis.subcategory;
  if (unset(cur.brand)) patch.brand = analysis.brand;
  if (unset(cur.colors)) patch.colors = JSON.stringify(analysis.colors ?? []);
  if (unset(cur.pattern)) patch.pattern = analysis.pattern;
  if (unset(cur.material)) patch.material = analysis.material;
  if (cur.formality === 2) patch.formality = analysis.formality;
  if (cur.warmth === 3) patch.warmth = analysis.warmth;
  if (unset(cur.seasons)) patch.seasons = JSON.stringify(analysis.seasons ?? []);
  if (unset(cur.fit)) patch.fit = fitForCategory(category, analysis.fit);
  if (unset(cur.size)) patch.size = analysis.size;
  if (unset(cur.care)) patch.care = analysis.care;
  if (unset(cur.styleDescription)) patch.styleDescription = analysis.styleDescription;

  const [row] = await db
    .update(t.items)
    .set(patch)
    .where(
      and(
        eq(t.items.id, itemId),
        eq(t.items.accountId, accountId),
        eq(t.items.name, cur.name),
        // Untouched since we read it, or she wins.
        eq(t.items.updatedAt, cur.updatedAt),
      ),
    )
    .returning();

  if (!row) return false;
  await syncFts(row);
  logWrite("label-unedited", accountId, itemId);
  if (guarded.from) logGuard(accountId, itemId, guarded.from, guarded.category);
  return true;
}

/**
 * Records that the AI could not read this one — UNLESS IT ALREADY HAS A NAME.
 *
 * A garment goes back to `pending` every time a photo is attached to it, so a
 * piece she photographs three times is read three times. If the second or
 * third read fails, the first one's answer is still on the row — and marking
 * it `failed` puts an amber "Needs a name" badge on a garment called "Mustang
 * faded grey slim jeans". Reported exactly that way: "what does need a name
 * mean? Because it did have a name and it's asking for need a name."
 *
 * `ai_generated` is the honest test: `applyLabel` sets it, so a 1 means a
 * model has successfully named this garment at some point. A later failure
 * costs nothing and the garment returns to `done`. Only a piece that has never
 * been read is `failed`, which is what the badge is for.
 *
 * One statement rather than a read and a write, so two reads finishing at once
 * cannot race into the wrong answer.
 */
export async function markLabelFailed(itemId: string, accountId: string): Promise<void> {
  const db = await getDb();
  await db
    .update(t.items)
    .set({
      labelState: sql`case when ${t.items.aiGenerated} = 1 then 'done' else 'failed' end`,
      updatedAt: Math.floor(Date.now() / 1000),
    })
    .where(
      and(
        eq(t.items.id, itemId),
        eq(t.items.accountId, accountId),
        eq(t.items.labelState, "pending"),
      ),
    );
}

/** The garment these photos belong to, if one is waiting for its label. */
export async function pendingItemForImages(
  imageIds: string[],
  accountId: string,
): Promise<string | null> {
  if (!imageIds.length) return null;
  const db = await getDb();
  const rows = await db
    .select({ itemId: t.itemImages.itemId })
    .from(t.itemImages)
    .innerJoin(t.items, eq(t.items.id, t.itemImages.itemId))
    .where(
      and(
        inArray(t.itemImages.imageId, imageIds),
        eq(t.items.accountId, accountId),
        eq(t.items.labelState, "pending"),
      ),
    )
    .limit(1);
  return rows[0]?.itemId ?? null;
}

export interface ClosetProgress {
  /** Garments the AI is still reading. */
  reading: number;
  /** Garments it has read that nobody has confirmed yet. */
  toReview: number;
  /** Garments it could not read at all. */
  failed: number;
  /** Labels cleared in bulk that nobody has read. Recoverable, not outstanding. */
  dismissed: number;
}

/**
 * The three numbers the capture loop needs to be legible.
 *
 * One query rather than three, because this is polled while she is
 * photographing — the moment the app can least afford to be chatty.
 */
export async function closetProgress(): Promise<ClosetProgress> {
  const db = await getDb();
  const accountId = await currentAccountId();
  const [row] = await db
    .select({
      reading: sql<number>`sum(case when ${t.items.labelState} = 'pending' then 1 else 0 end)`,
      failed: sql<number>`sum(case when ${t.items.labelState} = 'failed' then 1 else 0 end)`,
      toReview: sql<number>`sum(case when ${t.items.labelState} = 'done'
        and ${t.items.aiGenerated} = 1
        and ${t.items.reviewedAt} is null then 1 else 0 end)`,
      dismissed: sql<number>`sum(case when ${t.items.reviewedVia} = 'dismissed' then 1 else 0 end)`,
    })
    .from(t.items)
    .where(eq(t.items.accountId, accountId));

  return {
    reading: Number(row?.reading ?? 0),
    failed: Number(row?.failed ?? 0),
    toReview: Number(row?.toReview ?? 0),
    dismissed: Number(row?.dismissed ?? 0),
  };
}

/**
 * Garments the AI has labelled that nobody has confirmed, oldest first.
 *
 * Oldest first on purpose: this is a queue to be worked through, and starting
 * at the newest means the pieces photographed first are the ones that never
 * get looked at.
 */
export async function reviewQueue(limit = 50): Promise<Item[]> {
  const db = await getDb();
  const accountId = await currentAccountId();
  const rows = await db
    .select()
    .from(t.items)
    .where(
      and(
        eq(t.items.accountId, accountId),
        eq(t.items.labelState, "done"),
        eq(t.items.aiGenerated, 1),
        isNull(t.items.reviewedAt),
      ),
    )
    .orderBy(t.items.createdAt)
    .limit(limit);

  const images = await imageIdsFor(rows.map((r) => r.id));
  return rows.map((r) => hydrate(r, images.get(r.id) ?? []));
}

/**
 * How a garment left the review queue, weakest first.
 *
 * The order is the whole point: writes are upgrade-only, so a garment she
 * edited on Tuesday and merely opened on Friday still reads `edited`. Anything
 * else would let a glance quietly erase the record of a real correction, which
 * is the evidence `item_analyses` exists to hold onto.
 */
export const REVIEW_VIA = ["dismissed", "opened", "confirmed", "edited"] as const;
export type ReviewVia = (typeof REVIEW_VIA)[number];

/** True for the two that are a person actually endorsing or answering a label. */
export function isEndorsement(via: string | null): boolean {
  return via === "confirmed" || via === "edited";
}

/**
 * Takes a garment out of the review queue, recording how it got out.
 *
 * `reviewedAt` moves every time — it is "when did this stop being outstanding",
 * and the queue is the only thing that reads it. `reviewedVia` only ever moves
 * UP the REVIEW_VIA ladder, in SQL rather than read-then-write so two taps
 * racing cannot land the weaker one last.
 */
export async function markReviewed(id: string, via: ReviewVia): Promise<boolean> {
  const db = await getDb();
  const accountId = await currentAccountId();
  const rank = REVIEW_VIA.indexOf(via);
  const rows = await db
    .update(t.items)
    .set({
      reviewedAt: Math.floor(Date.now() / 1000),
      reviewedVia: sql`case when ${rankExpr()} > ${rank}
        then ${t.items.reviewedVia} else ${via} end`,
    })
    .where(and(eq(t.items.id, id), eq(t.items.accountId, accountId)))
    .returning({ id: t.items.id });
  return rows.length > 0;
}

/**
 * The stored value's position on the ladder, as SQL.
 *
 * NULL and anything unrecognised rank -1, so a garment that has never left the
 * queue always takes the incoming value. `CASE x WHEN ...` never matches NULL.
 */
function rankExpr() {
  return sql`(case ${t.items.reviewedVia}
    when 'dismissed' then 0 when 'opened' then 1
    when 'confirmed' then 2 when 'edited' then 3 else -1 end)`;
}

/**
 * Clears the whole unconfirmed queue at once.
 *
 * She asked for this directly: "there should be a button somewhere just like
 * dismiss all, in case I'm not going to look through all of them because
 * otherwise it's going to get annoying." A queue you cannot put down is a
 * queue that trains you to ignore the badge.
 *
 * It touches only AI labels nobody has confirmed. Garments the model FAILED to
 * read are deliberately left behind: those have no label to dismiss — they are
 * called "New piece" and would be invisible in the closet forever — so
 * dismissing them would be dropping work, not declining it.
 *
 * Every row is marked `dismissed`, which is what makes this recoverable: the
 * closet can still show exactly these, and nothing downstream mistakes them for
 * labels a person agreed with.
 */
export async function dismissReviewQueue(): Promise<number> {
  const db = await getDb();
  const accountId = await currentAccountId();
  const rows = await db
    .update(t.items)
    .set({ reviewedAt: Math.floor(Date.now() / 1000), reviewedVia: "dismissed" })
    .where(
      and(
        eq(t.items.accountId, accountId),
        eq(t.items.labelState, "done"),
        eq(t.items.aiGenerated, 1),
        isNull(t.items.reviewedAt),
      ),
    )
    .returning({ id: t.items.id });
  for (const row of rows) logWrite("dismiss", accountId, row.id);
  return rows.length;
}

/**
 * Takes a photo off a garment.
 *
 * THE LAST ONE CANNOT GO. A garment with no photo has nothing to render in the
 * grid and nothing to re-read, and silently turning "remove" into "delete the
 * whole piece" is the kind of helpfulness nobody asks for twice. The caller
 * gets `"last"` and says so; deleting the garment is its own control, in the
 * header, where it already is.
 *
 * REMOVING THE FRONT PROMOTES THE NEXT ONE, with no prompt. Somebody removing
 * the cover shot is not asking to choose a new cover, they are asking for that
 * photo to be gone — and order is the only thing there is to go on.
 *
 * The image row itself is deleted only when nothing else uses it. Photos are
 * content-addressed and deduped within a closet, so the same shot attached to
 * two garments is ONE row: dropping it because one of them let go would take
 * the other's picture with it. Same check `deleteItem` makes.
 */
export async function detachPhoto(
  itemId: string,
  imageId: string,
): Promise<{ imageIds: string[] } | "last" | null> {
  const db = await getDb();
  const accountId = await currentAccountId();

  const [item] = await db
    .select()
    .from(t.items)
    .where(and(eq(t.items.id, itemId), eq(t.items.accountId, accountId)))
    .limit(1);
  if (!item) return null;

  const existing = await db
    .select({ imageId: t.itemImages.imageId, sortOrder: t.itemImages.sortOrder })
    .from(t.itemImages)
    .where(eq(t.itemImages.itemId, itemId))
    .orderBy(asc(t.itemImages.sortOrder));

  if (!existing.some((e) => e.imageId === imageId)) return null;
  if (existing.length <= 1) return "last";

  await db
    .delete(t.itemImages)
    .where(and(eq(t.itemImages.itemId, itemId), eq(t.itemImages.imageId, imageId)));

  const remaining = existing.filter((e) => e.imageId !== imageId).map((e) => e.imageId);

  // Re-number, so "the next one" keeps meaning something after a few removals.
  for (const [index, id] of remaining.entries()) {
    await db
      .update(t.itemImages)
      .set({ sortOrder: index })
      .where(and(eq(t.itemImages.itemId, itemId), eq(t.itemImages.imageId, id)));
  }

  /*
   * The front must always be one of the photos that are left — and "was it the
   * one removed?" is not the same question. A garment created without photos
   * and given some afterwards had `primary_image_id` NULL the whole time (the
   * grid falls back to the first id, so nothing looked wrong), and a check
   * against the removed id would leave that NULL forever. Asking whether the
   * stored value still points at something covers both.
   */
  if (!item.primaryImageId || !remaining.includes(item.primaryImageId)) {
    await db
      .update(t.items)
      .set({ primaryImageId: remaining[0] ?? null, updatedAt: Math.floor(Date.now() / 1000) })
      .where(and(eq(t.items.id, itemId), eq(t.items.accountId, accountId)));
  }

  if (!(await imageInUse(imageId))) await deleteImage(imageId);

  logWrite("detach", accountId, itemId);
  return { imageIds: remaining };
}

/**
 * Read the photos again, on purpose, replacing the labels.
 *
 * THIS IS THE ONE PLACE `reviewed_via` MOVES DOWN THE LADDER, and it is
 * deliberate rather than a bug in the upgrade-only rule. That rule exists so a
 * glance at a garment she corrected last week cannot downgrade it. Here the
 * labels genuinely become AI-written again, so the garment belongs back in the
 * queue — `reviewed_at` clears and `reviewed_via` resets, because nobody has
 * read THESE labels.
 *
 * It also has to move `label_state` back to `pending`, and that is not
 * cosmetic: `applyLabel` writes only while a garment is pending, so that a
 * slow model can never overwrite somebody who gave up waiting and typed the
 * name herself. Without this the whole feature is a silent no-op — the call is
 * made, the money is spent, and nothing changes.
 *
 * `item_analyses` needs nothing. It is append-only and already expects a
 * garment to be analysed more than once; a re-read is a new row with its own
 * model and variant, which is what it was built for.
 */
export async function markForReread(itemId: string): Promise<string[] | null> {
  const db = await getDb();
  const accountId = await currentAccountId();

  const [item] = await db
    .select({ id: t.items.id })
    .from(t.items)
    .where(and(eq(t.items.id, itemId), eq(t.items.accountId, accountId)))
    .limit(1);
  if (!item) return null;

  const rows = await db
    .select({ imageId: t.itemImages.imageId })
    .from(t.itemImages)
    .where(eq(t.itemImages.itemId, itemId))
    .orderBy(asc(t.itemImages.sortOrder));
  if (!rows.length) return null;

  await db
    .update(t.items)
    .set({
      labelState: "pending",
      reviewedAt: null,
      reviewedVia: null,
      updatedAt: Math.floor(Date.now() / 1000),
    })
    .where(and(eq(t.items.id, itemId), eq(t.items.accountId, accountId)));

  logWrite("reread", accountId, itemId);
  return rows.map((r) => r.imageId);
}

/**
 * Adds a photo to a garment that already exists, and says whether that garment
 * should be read again.
 *
 * Angles used to belong to a draft: three photos went to the model together
 * before anything was saved. Now the garment is saved the moment the first
 * photo lands, so a second angle is an operation on an ITEM — which changes
 * what it may do.
 *
 * Re-labelling is offered ONLY while she has not confirmed the garment. Once
 * she has agreed with a label or typed one herself, a new photo attaches and
 * nothing is overwritten: the point of an extra angle is to tell the model
 * more, and a model that answers over the top of her is the bug `applyLabel`
 * exists to prevent. She can still ask for it explicitly by editing.
 *
 * Returns every photo on the garment, because re-reading means showing the
 * model all of them together — a care label in shot three is the whole reason
 * the feature exists.
 */
export const MAX_PHOTOS_PER_ITEM = 5;

export async function attachPhoto(
  itemId: string,
  imageId: string,
): Promise<{ imageIds: string[]; relabel: boolean } | "full" | null> {
  const db = await getDb();
  const accountId = await currentAccountId();

  const [item] = await db
    .select()
    .from(t.items)
    .where(and(eq(t.items.id, itemId), eq(t.items.accountId, accountId)))
    .limit(1);
  if (!item) return null;

  const existing = await db
    .select({ imageId: t.itemImages.imageId, sortOrder: t.itemImages.sortOrder })
    .from(t.itemImages)
    .where(eq(t.itemImages.itemId, itemId));

  // Idempotent: photos are content-addressed, so the same shot twice is the
  // same id, and attaching it again must not duplicate the row.
  const already = existing.some((e) => e.imageId === imageId);
  /*
   * FIVE PHOTOS, READ THREE. "The first picture is the front. Then I can add
   * two, three, four, let's say up to four other pictures."
   *
   * The cap is here rather than in the route because this is the only writer,
   * and it is a cap rather than a silent drop: a sixth photo the app accepts
   * and then ignores is worse than one it declines. The vision call still
   * takes `slice(0, 3)` — storing a picture and reading it are different
   * budgets, and the back of a garment is worth keeping whether or not the
   * model looks at it.
   */
  if (!already && existing.length >= MAX_PHOTOS_PER_ITEM) return "full";

  if (!already) {
    await db.insert(t.itemImages).values({
      itemId,
      imageId,
      sortOrder: existing.length,
    });
  }

  const imageIds = [...existing.map((e) => e.imageId), imageId].filter(
    (id, i, all) => all.indexOf(id) === i,
  );

  // The first photo on a garment that had none becomes its front. `createItem`
  // does this when it is handed images; a garment created empty and
  // photographed afterwards was getting no front at all.
  if (!item.primaryImageId) {
    await db
      .update(t.items)
      .set({ primaryImageId: imageIds[0], updatedAt: Math.floor(Date.now() / 1000) })
      .where(and(eq(t.items.id, itemId), eq(t.items.accountId, accountId)));
  }

  const relabel = item.reviewedAt === null;
  if (relabel) {
    // Back to pending so applyLabel is allowed to write the richer answer, and
    // so the closet says it is being read again.
    await db
      .update(t.items)
      .set({ labelState: "pending", updatedAt: Math.floor(Date.now() / 1000) })
      .where(and(eq(t.items.id, itemId), eq(t.items.accountId, accountId)));
  }

  logWrite(relabel ? "attach-relabel" : "attach", accountId, itemId);
  return { imageIds, relabel };
}
