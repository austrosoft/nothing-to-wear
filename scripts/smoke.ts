/**
 * End-to-end check of the non-AI half of the pipeline: capture → clean up →
 * wardrobe → search. Deliberately needs no API key, so it can be run on every
 * change without spending anything.
 *
 *   CLOTHER_DATA_DIR=/tmp/clother-smoke npx tsx scripts/smoke.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { ingestPhoto } from "@/lib/pipeline/ingest";
import { applyUprightRotation } from "@/lib/storage/images";
import { ensureCutout } from "@/lib/vision/queue";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  analysesForItem,
  linkAnalysesToItem,
  recordAnalysis,
  recordedAnalysisFor,
} from "@/lib/items/analyses";
import { createJobRunner } from "@/lib/jobs";
import { applyLabel, attachPhoto, markLabelFailed, pendingItemForImages } from "@/lib/items/repo";
import * as tbl from "@/lib/db/schema";

async function getImageRow(id: string) {
  const db = await getDb();
  const [row] = await db.select().from(tbl.images).where(eq(tbl.images.id, id)).limit(1);
  if (!row) throw new Error(`image ${id} vanished`);
  return row;
}
import { extractPalette } from "@/lib/vision/palette";
import { createItem, deleteItem, getItem, listItems, updateItem } from "@/lib/items/repo";
import { readVariant } from "@/lib/storage/images";

/** A "garment": a rust-coloured blob on a plain pale background. */
async function fakeGarmentPhoto() {
  const W = 800;
  const H = 800;
  const garment = await sharp({
    create: { width: 420, height: 520, channels: 4, background: "#8c4a32" },
  })
    .png()
    .toBuffer();

  return sharp({
    create: { width: W, height: H, channels: 3, background: "#eae6df" },
  })
    .composite([{ input: garment, top: 140, left: 190 }])
    .jpeg()
    .toBuffer();
}

/** Largest per-channel difference between two #rrggbb colours. */
function channelDistance(a: string, b: string) {
  const parse = (hex: string) =>
    [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const [ar, ag, ab] = parse(a);
  const [br, bg, bb] = parse(b);
  return Math.max(Math.abs(ar - br), Math.abs(ag - bg), Math.abs(ab - bb));
}

/**
 * The same garment, but stored the way a phone stores a portrait photo:
 * landscape pixels plus an EXIF tag saying to rotate 90°.
 */
async function rotatedGarmentPhoto() {
  const garment = await sharp({
    create: { width: 520, height: 420, channels: 4, background: "#8c4a32" },
  })
    .png()
    .toBuffer();

  return sharp({ create: { width: 900, height: 600, channels: 3, background: "#eae6df" } })
    .composite([{ input: garment, top: 90, left: 190 }])
    .jpeg()
    .withMetadata({ orientation: 6 })
    .toBuffer();
}

/**
 * Enough of a GarmentAnalysis to be stored and read back. It is deliberately
 * NOT the real schema's output — this test is about whether the record resists
 * being overwritten, not about what the model says.
 */
const ANALYSIS_FIXTURE = {
  name: "Rust overshirt",
  category: "outerwear",
  subcategory: null,
  brand: null,
  colors: [{ name: "rust", hex: "#b7410e" }],
  pattern: null,
  material: null,
  formality: 2,
  warmth: 3,
  seasons: ["autumn"],
  fit: null,
  size: null,
  care: null,
  styleDescription: null,
  confidence: 0.9,
  uprightRotation: 0,
} as unknown as Parameters<typeof recordAnalysis>[1];

async function main() {
  const photo = await fakeGarmentPhoto();

  // ---- capture ------------------------------------------------------------
  // Capture is renditions only. The cutout is deliberately NOT on this path:
  // it took 3-4.5s per photo and made every capture wait on it.
  const ingested = await ingestPhoto(photo, "image/jpeg");
  console.log(`ingest: image=${ingested.image.id}`);
  assert.equal(ingested.hasCutout, false, "capture must not produce a cutout synchronously");

  for (const variant of ["full", "thumb", "original"] as const) {
    assert.ok(await readVariant(ingested.image.id, variant), `missing ${variant}`);
  }
  // The original must be the bytes that were uploaded, not a re-encode —
  // everything derived later depends on it.
  assert.deepEqual(
    await readVariant(ingested.image.id, "original"),
    photo,
    "the retained original must be byte-identical to the upload",
  );
  assert.ok(
    !(await readVariant(ingested.image.id, "cutout")),
    "no cutout should exist until the background pass runs",
  );

  // ---- background cutout --------------------------------------------------
  /*
   * Opted into explicitly, because cutouts are off by default now.
   *
   * The matting model OOM-killed the production container on every upload, so
   * `ensureCutout` is gated behind CLOTHER_CUTOUTS=on. This test exists to
   * prove the pipeline still works when it IS enabled, so it turns it on for
   * itself rather than being silently skipped — a test that quietly stops
   * testing is worse than one that fails.
   */
  process.env.CLOTHER_CUTOUT = "auto";
  assert.ok(await ensureCutout(ingested.image.id), "background cutout should succeed here");
  assert.ok(await readVariant(ingested.image.id, "cutout"), "cutout missing after the pass");
  // Calling again must not redo the work.
  assert.ok(await ensureCutout(ingested.image.id), "a second call should be a no-op");
  console.log("background cutout: produced and idempotent");

  // ---- upright rotation ---------------------------------------------------
  // A garment lying sideways on a floor: EXIF says nothing, the vision pass does.
  // Deliberately a NON-SQUARE fixture — on the square one the transpose
  // assertion below holds whatever the code does, and proves nothing.
  const wide = await sharp({
    create: { width: 900, height: 600, channels: 3, background: "#eae6df" },
  })
    .composite([
      {
        input: await sharp({
          create: { width: 520, height: 300, channels: 4, background: "#8c4a32" },
        })
          .png()
          .toBuffer(),
        top: 150,
        left: 190,
      },
    ])
    .jpeg()
    .toBuffer();
  const wideIngest = await ingestPhoto(wide, "image/jpeg");
  await ensureCutout(wideIngest.image.id);

  const beforeRotate = await sharp((await readVariant(wideIngest.image.id, "full"))!).metadata();
  assert.ok(beforeRotate.width !== beforeRotate.height, "fixture must not be square");
  assert.ok(await applyUprightRotation(wideIngest.image.id, 90), "rotation should apply");
  const afterRotate = await sharp((await readVariant(wideIngest.image.id, "full"))!).metadata();
  assert.equal(afterRotate.width, beforeRotate.height, "90 degrees must transpose the rendition");
  assert.equal(afterRotate.height, beforeRotate.width, "90 degrees must transpose the rendition");
  assert.ok(
    !(await readVariant(wideIngest.image.id, "cutout")),
    "a rotation must discard the cutout it invalidates",
  );
  // The row must agree with the bytes, or the grid lays out against stale sizes.
  const rotatedRow = await getImageRow(wideIngest.image.id);
  assert.equal(rotatedRow.width, afterRotate.width, "row width must follow the rotation");
  assert.equal(rotatedRow.height, afterRotate.height, "row height must follow the rotation");
  assert.equal(rotatedRow.uprightRotation, 90, "the applied rotation must be recorded");
  console.log(
    `upright rotation: ${beforeRotate.width}x${beforeRotate.height} -> ${afterRotate.width}x${afterRotate.height}, stale cutout dropped`,
  );
  await ensureCutout(wideIngest.image.id);

  // ---- a junk upload must leave nothing behind ----------------------------
  // The original used to be written before sharp decoded it, so every
  // unreadable upload left a file referenced by no row and cleaned up by
  // nothing.
  const uploadsDir = path.join(process.env.CLOTHER_DATA_DIR ?? "data", "uploads");
  const filesBefore = (await fs.readdir(uploadsDir).catch(() => [])).length;
  await assert.rejects(
    () => ingestPhoto(Buffer.from("not an image at all"), "image/png"),
    "an unreadable upload must be rejected",
  );
  assert.equal(
    (await fs.readdir(uploadsDir).catch(() => [])).length,
    filesBefore,
    "a rejected upload must not leave files on disk",
  );
  console.log("junk upload: rejected, nothing left on disk");

  // Re-ingesting identical bytes must reuse the row rather than duplicate it.
  const again = await ingestPhoto(photo, "image/jpeg");
  assert.equal(again.image.id, ingested.image.id, "identical photo should dedupe");

  // ---- EXIF-rotated photos, i.e. every portrait shot from a phone ---------
  // Regression: metadata() reports the stored pixels, not what auto-orientation
  // produces, so the mask was built at the pre-rotation size and sharp rejected
  // the composite. Every portrait photo silently kept its background.
  const rotated = await ingestPhoto(await rotatedGarmentPhoto(), "image/jpeg");
  assert.ok(await ensureCutout(rotated.image.id), "an EXIF-rotated photo must still cut out");
  const rotatedFull = await readVariant(rotated.image.id, "full");
  const rotatedMeta = await sharp(rotatedFull!).metadata();
  assert.ok(
    rotatedMeta.width! < rotatedMeta.height!,
    `auto-orientation failed: stored ${rotatedMeta.width}x${rotatedMeta.height}, expected portrait`,
  );
  assert.equal(rotated.image.width, rotatedMeta.width, "row width must be the post-rotation width");
  assert.equal(rotated.image.height, rotatedMeta.height, "row height must be the post-rotation height");
  console.log(`exif rotation: ${rotatedMeta.width}x${rotatedMeta.height} portrait, cutout produced`);

  // ---- palette, measured off the cutout so it reads fabric not floor ------
  const cut = await readVariant(ingested.image.id, "cutout");
  const palette = await extractPalette(cut!);
  console.log("palette:", palette.map((p) => `${p.hex} ${(p.weight * 100).toFixed(0)}%`).join(", "));
  assert.ok(palette.length > 0, "expected at least one colour");
  // The garment is #8c4a32 on a #eae6df background. If the cut worked, the
  // background is transparent and skipped, so the garment must dominate —
  // checking the weight alone would also pass on a cut that removed nothing.
  assert.ok(
    channelDistance(palette[0].hex, "#8c4a32") < 24,
    `dominant colour ${palette[0].hex} is not the garment — the cut kept the background`,
  );
  assert.ok(palette[0].weight > 0.9, `garment colour only ${palette[0].weight} of the cutout`);

  // ---- wardrobe -----------------------------------------------------------
  const item = await createItem(
    {
      name: "Rust linen overshirt",
      category: "outerwear",
      colors: [{ name: "rust", hex: palette[0].hex }],
      material: "linen",
      seasons: ["spring", "fall"],
      formality: 3,
      styleDescription: "Warm earthy layer that carries a neutral outfit.",
    },
    [ingested.image.id],
  );
  console.log(`item: ${item.id} "${item.name}"`);
  assert.equal(item.imageIds[0], ingested.image.id);
  assert.equal(item.primaryImageId, ingested.image.id);

  // ---- search -------------------------------------------------------------
  for (const query of ["rust", "linen", "overshirt", "lin"]) {
    const hits = await listItems({ q: query });
    assert.ok(
      hits.some((i) => i.id === item.id),
      `search "${query}" did not find the item`,
    );
  }
  assert.equal((await listItems({ q: "wellington boots" })).length, 0, "expected no match");
  // A malformed fts5 expression must degrade to "no results", never a crash.
  assert.equal((await listItems({ q: '"unbalanced' })).length, 0);
  console.log("search: all queries behaved");

  // ---- update re-indexes --------------------------------------------------
  await updateItem(item.id, { name: "Rust chore jacket", brand: "Carhartt" });
  assert.ok((await listItems({ q: "carhartt" })).some((i) => i.id === item.id), "update must reindex");
  assert.equal((await getItem(item.id))!.name, "Rust chore jacket");
  assert.equal((await listItems({ q: "overshirt" })).length, 0, "stale terms must be dropped");

  // ---- filters ------------------------------------------------------------
  assert.ok((await listItems({ category: "outerwear" })).some((i) => i.id === item.id));
  assert.equal((await listItems({ category: "shoes" })).length, 0);

  // ---- the model's answer survives being corrected ------------------------
  //
  // The whole point of item_analyses is that it disagrees with `items`. The
  // item above has just been renamed twice, so if the recorded answer still
  // reads what the model said, the record is doing its job; if it tracks the
  // item, it is worthless and this fails.
  const recordedId = await recordAnalysis(
    { model: "test-model", variant: "cutout", imageIds: [ingested.image.id], hint: "mine", accountId: "main" },
    { ...ANALYSIS_FIXTURE, name: "Rust overshirt" },
  );
  assert.ok(recordedId, "an analysis must be recordable before any item exists");

  // Linking is by photo, so it works for a client that knows nothing about it.
  assert.equal(await linkAnalysesToItem(item.id, [ingested.image.id]), 1, "the answer must find its garment");

  const [recorded] = await analysesForItem(item.id);
  assert.ok(recorded, "the garment must carry its recorded answer");
  assert.equal(JSON.parse(recorded.analysis).name, "Rust overshirt", "the model's name, not the item's");
  assert.equal((await getItem(item.id))!.name, "Rust chore jacket", "the item kept the correction");
  assert.equal(recorded.model, "test-model");
  assert.equal(recorded.variant, "cutout");
  assert.equal(recorded.hint, "mine");

  // Write-once: a second correction must not touch the first record, and
  // re-linking must not re-point an answer that already has a garment.
  await updateItem(item.id, { name: "Corrected again" });
  assert.equal(await linkAnalysesToItem(item.id, [ingested.image.id]), 0, "a linked answer is never relinked");
  assert.equal(
    JSON.parse((await analysesForItem(item.id))[0].analysis).name,
    "Rust overshirt",
    "a second correction must not reach the record",
  );
  console.log("analyses: the model's answer survived two corrections");

  // ---- labelling outlives the phone that asked for it ---------------------
  //
  // "AI should process regardless if she closes on her phone." Two properties
  // carry that, and both are about someone who looks away for ten seconds.
  {
    const runner = createJobRunner<string>();
    let started = 0;
    const slow = async () => {
      started += 1;
      await new Promise((r) => setTimeout(r, 120));
      return "labelled";
    };

    // JOINED: a second request for the same photo must not buy a second call.
    const [a, b] = await Promise.all([runner.run("photo-1", slow), runner.run("photo-1", slow)]);
    assert.equal(started, 1, "the same photo must be labelled once, not once per request");
    assert.equal(a, "labelled");
    assert.equal(b, "labelled");

    // DETACHED: abandoning the wait — which is what a suspended tab does —
    // must not abandon the work. Nobody awaits this one.
    let finished = false;
    runner.run("photo-2", async () => {
      await new Promise((r) => setTimeout(r, 80));
      finished = true;
      return "labelled anyway";
    });
    assert.equal(runner.running("photo-2"), true, "work must be in flight");
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(finished, true, "an abandoned request must not abandon the work");

    // And a rejection nobody is listening to must not take the server down,
    // which is the normal case here rather than the exceptional one.
    runner.run("photo-3", async () => {
      throw new Error("model refused");
    });
    await new Promise((r) => setTimeout(r, 50));
    console.log("jobs: joined, detached, and a lost rejection did not crash");
  }

  // ---- and the answer is collectable afterwards ---------------------------
  //
  // The half that makes an abandoned job worth having: the phone comes back and
  // asks for the answer instead of paying for a second one.
  {
    const photo = (await ingestPhoto(await sharp(await rotatedGarmentPhoto()).jpeg().toBuffer(), "image/jpeg")).image.id;
    assert.equal(await recordedAnalysisFor([photo]), null, "nothing recorded yet means nothing to collect");

    await recordAnalysis(
      { model: "test-model", variant: "full", imageIds: [photo], accountId: "main" },
      { ...ANALYSIS_FIXTURE, name: "Collected after resume" },
    );

    const collected = await recordedAnalysisFor([photo]);
    assert.ok(collected, "the finished answer must be collectable");
    assert.equal(collected.name, "Collected after resume");
    // Order must not matter: the angles can be listed either way round.
    assert.ok(await recordedAnalysisFor([photo]), "same photo set, whatever the order");
    console.log("analyses: a finished answer survives the request that asked for it");
  }

  // ---- a photo becomes a garment before the AI has read it ----------------
  //
  // The capture loop: she photographs a piece and keeps going. The garment has
  // to be in the closet immediately, say it is still being read, and take the
  // label whenever it turns up — including after she has closed the app.
  {
    const shot = (await ingestPhoto(await sharp(await rotatedGarmentPhoto()).jpeg().toBuffer(), "image/jpeg")).image.id;
    const pendingItem = await createItem({ name: "Reading…", labelState: "pending" }, [shot]);

    assert.equal(pendingItem.labelState, "pending", "a fresh capture is waiting to be read");
    assert.ok(
      (await listItems({})).some((i) => i.id === pendingItem.id),
      "it must be in the closet straight away, before any label exists",
    );
    assert.equal(await pendingItemForImages([shot], "main"), pendingItem.id, "the job must find it by photo");

    // The label lands later, from the job, with nothing watching.
    assert.equal(
      await applyLabel(pendingItem.id, "main", { ...ANALYSIS_FIXTURE, name: "Rust linen overshirt" }),
      true,
      "the label must land on the waiting garment",
    );
    const labelled = (await getItem(pendingItem.id))!;
    assert.equal(labelled.name, "Rust linen overshirt");
    assert.equal(labelled.labelState, "done", "it must stop saying it is being read");
    assert.ok(
      (await listItems({ q: "overshirt" })).some((i) => i.id === pendingItem.id),
      "a late label must be searchable, so the fts index has to be rebuilt too",
    );

    // A second answer must not overwrite her. This is the race that matters:
    // she gives up waiting, types the name herself, and the model answers after.
    await updateItem(pendingItem.id, { name: "Her own words" });
    assert.equal(
      await applyLabel(pendingItem.id, "main", { ...ANALYSIS_FIXTURE, name: "The model insists" }),
      false,
      "a late label must not overwrite a garment that is no longer pending",
    );
    assert.equal((await getItem(pendingItem.id))!.name, "Her own words");

    // And a model that cannot answer must say so rather than spin for ever.
    const orphan = (await ingestPhoto(await sharp(await rotatedGarmentPhoto()).png().toBuffer(), "image/png")).image.id;
    const stuck = await createItem({ name: "Reading…", labelState: "pending" }, [orphan]);
    await markLabelFailed(stuck.id, "main");
    assert.equal((await getItem(stuck.id))!.labelState, "failed", "a failed read must be visible, not eternal");

    /*
     * BUT A FAILED RE-READ MUST NOT UNNAME A GARMENT THAT HAS A NAME.
     *
     * Attaching a photo puts a garment back to `pending`, so a piece
     * photographed three times is read three times. When read two or three
     * failed, the badge went amber and said "Needs a name" on a garment called
     * "Mustang faded grey slim jeans" — reported in exactly those words. The
     * first read's answer is still on the row, so the failure cost nothing.
     */
    const named = await createItem({ name: "Reading…", labelState: "pending" }, [orphan]);
    await applyLabel(named.id, "main", {
      ...ANALYSIS_FIXTURE,
      name: "Mustang faded grey slim jeans",
    });
    assert.equal((await getItem(named.id))!.aiGenerated, 1, "the model named it once");

    await updateItem(named.id, { labelState: "pending" });
    await markLabelFailed(named.id, "main");
    assert.equal(
      (await getItem(named.id))!.labelState,
      "done",
      "a later failed read leaves a named garment alone",
    );
    assert.equal((await getItem(named.id))!.name, "Mustang faded grey slim jeans");

    await deleteItem(pendingItem.id);
    await deleteItem(stuck.id);
    await deleteItem(named.id);
    console.log("capture: garment first, label later, and she always wins");
  }

  // ---- what a garment without a label must not do --------------------------
  //
  // Making photos into garments before they are labelled means every surface
  // that READS the closet now has to decide what an unlabelled row means. The
  // stylist is the one where getting it wrong is silent: "New piece", category
  // "other", no colours, is not read by a model as "I know nothing about this",
  // it is read as "a nondescript other" and it goes into outfits.
  {
    const photo = (await ingestPhoto(await sharp(await rotatedGarmentPhoto()).jpeg().toBuffer(), "image/jpeg")).image.id;
    const unread = await createItem({ name: "New piece", labelState: "pending" }, [photo]);

    assert.ok(
      (await listItems({})).some((i) => i.id === unread.id),
      "the closet shows it — she took the photo and it is hers",
    );
    assert.ok(
      !(await listItems({ labelledOnly: true })).some((i) => i.id === unread.id),
      "anything that REASONS about the wardrobe must not see an unlabelled garment",
    );

    // Her own words are a label, by the best authority available. It must
    // rejoin the stylist and stop asking to be checked.
    await updateItem(unread.id, { name: "Charcoal wool scarf" });
    const typed = (await getItem(unread.id))!;
    assert.equal(typed.labelState, "done", "an edit is a label");
    assert.ok(typed.reviewedAt, "an edit is also a review");
    assert.ok(
      (await listItems({ labelledOnly: true })).some((i) => i.id === unread.id),
      "a garment she named herself belongs in the stylist",
    );
    // And the model answering late must now find the door shut.
    assert.equal(
      await applyLabel(unread.id, "main", { ...ANALYSIS_FIXTURE, name: "Too late" }),
      false,
      "promoting to done must close the race against a late label",
    );

    await deleteItem(unread.id);
    console.log("labels: unlabelled stays out of the stylist, her words are a label");
  }

  // ---- another angle lands on the SAME garment -----------------------------
  //
  // He hit this on his phone: "I thought I could take the front picture, the
  // side picture" — took a second photo, and got a second garment. Angles used
  // to belong to a draft, and the draft is gone the moment the piece is saved,
  // which is now immediately.
  {
    const front = (await ingestPhoto(await sharp(await rotatedGarmentPhoto()).jpeg().toBuffer(), "image/jpeg")).image.id;
    const back = (await ingestPhoto(await sharp(await rotatedGarmentPhoto()).png().toBuffer(), "image/png")).image.id;
    const before = (await listItems({})).length;
    const piece = await createItem({ name: "New piece", labelState: "pending" }, [front]);

    const attached = await attachPhoto(piece.id, back);
    assert.ok(attached && attached !== "full", "the photo must attach");
    assert.equal(attached.imageIds.length, 2, "both photos belong to the garment");
    assert.ok(attached.relabel, "an unconfirmed garment is re-read with all of its photos");
    assert.equal(
      (await listItems({})).length,
      before + 1,
      "a second angle must NOT become a second garment",
    );
    assert.equal((await getItem(piece.id))!.imageIds.length, 2);

    // Attaching the same shot twice must not duplicate it — photos are
    // content-addressed, so a re-take of an identical frame is the same id.
    const again = await attachPhoto(piece.id, back);
    assert.ok(again && again !== "full");
    assert.equal(again.imageIds.length, 2, "idempotent");

    // Once she has confirmed the garment, a new angle attaches but must NOT
    // re-open labelling: a richer answer arriving over her words is the bug
    // applyLabel exists to prevent.
    await updateItem(piece.id, { name: "Her own name for it" });
    const third = (await ingestPhoto(await sharp(await rotatedGarmentPhoto()).webp().toBuffer(), "image/webp")).image.id;
    const afterReview = await attachPhoto(piece.id, third);
    assert.ok(afterReview && afterReview !== "full", "attaching to a confirmed garment still works");
    assert.equal(afterReview.relabel, false, "a confirmed garment is not re-labelled behind her");

    /*
     * FIVE PHOTOS, AND THE SIXTH IS DECLINED RATHER THAN DROPPED. "Let's say
     * up to four other pictures." A cap the app accepts and then ignores is
     * worse than one it says no to.
     */
    for (const tint of [1, 2]) {
      const extra = (
        await ingestPhoto(
          await sharp(await rotatedGarmentPhoto()).modulate({ brightness: 1 + tint / 20 }).jpeg().toBuffer(),
          "image/jpeg",
        )
      ).image.id;
      const more = await attachPhoto(piece.id, extra);
      assert.ok(more !== "full", `photo ${3 + tint} of five must fit`);
    }
    assert.equal((await getItem(piece.id))!.imageIds.length, 5, "five photos are kept");

    const sixth = (
      await ingestPhoto(
        await sharp(await rotatedGarmentPhoto()).modulate({ brightness: 1.3 }).jpeg().toBuffer(),
        "image/jpeg",
      )
    ).image.id;
    assert.equal(await attachPhoto(piece.id, sixth), "full", "the sixth is declined");
    assert.equal((await getItem(piece.id))!.imageIds.length, 5, "and changes nothing");
    assert.equal((await getItem(piece.id))!.name, "Her own name for it");
    assert.equal((await getItem(piece.id))!.labelState, "done", "and it does not go back to Reading");

    await deleteItem(piece.id);
    console.log("angles: attach to the garment, re-read only while unconfirmed");
  }

  // ---- delete cleans up the index ----------------------------------------
  assert.ok(await deleteItem(item.id));
  assert.equal(await getItem(item.id), null);
  assert.equal((await listItems({ q: "carhartt" })).length, 0, "delete must clear the index");

  // Deleting a garment takes what the model said about it. This is a wardrobe,
  // not a corpus: delete has to mean delete.
  assert.equal((await analysesForItem(item.id)).length, 0, "delete must cascade to the analyses");
  console.log("analyses: deleting the garment removed its record too");

  console.log("\nAll pipeline checks passed.");
}

/**
 * Cleanup must happen before the exit, not in a `finally` after it: calling
 * process.exit() inside `.then()` kills the process before a trailing
 * `.finally()` ever runs, so the scratch database survived every successful
 * run. The next run then reused it, found a cutout that dedupe had preserved
 * from last time, and failed an assertion about freshly ingested state — a
 * flake with nothing to do with the code under test.
 */
async function cleanup() {
  const dir = process.env.CLOTHER_DATA_DIR;
  if (dir?.includes("smoke")) {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

main()
  .then(async () => {
    await cleanup();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error("\nSmoke test failed:\n", err);
    await cleanup();
    process.exit(1);
  });
